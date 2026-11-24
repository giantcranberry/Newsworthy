/**
 * Media lists (pitch_groups) for a brand.
 *
 * - A brand can have many user-created lists plus at most one Newsworthy Curated
 *   list (pitch_groups.is_curated), which only the journalist hunter writes.
 * - Users can't add to, remove from, rename, delete, or copy out of the curated
 *   list, and never see curated emails — only name + publication.
 * - No contact may be on any list without an email.
 * - A brand may email each curated journalist at most once every 28 days
 *   (per brand). User lists have no frequency limit.
 *
 * Scope: media lists only. The Share list (advocacy_groups / advocate rows in
 * crm_contacts) is not read or written here.
 */
import { db } from '@/db'
import {
  pitchGroups,
  crmContacts,
  mediaListMembers,
  curatedJournalists,
  curatedListMembers,
  curatedJournalistSends,
  releaseMediaLists,
  pitchSends,
  suppressions,
  company,
  CURATED_SEND_WINDOW_DAYS,
} from '@/db/schema'
import { and, asc, desc, eq, ilike, inArray, isNull, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { createHash, randomUUID } from 'crypto'

export { CURATED_LIST_NAME, CURATED_SEND_WINDOW_DAYS } from '@/db/schema'

export const MAX_LIST_NAME_LENGTH = 48

/** Advisory-lock namespace for per-brand curated send claims. */
const CURATED_SEND_LOCK_NS = 72_810

export type MediaList = typeof pitchGroups.$inferSelect

export interface MediaListSummary {
  id: number
  uuid: string
  name: string
  description: string | null
  isCurated: boolean
  contactCount: number
  createdAt: string | null
}

const newUuid = () => randomUUID().replace(/-/g, '')

function activeListsFor(companyId: number) {
  return and(eq(pitchGroups.coId, companyId), sql`${pitchGroups.isDeleted} IS NOT TRUE`)
}

/** A crm_contacts row that is allowed on a media list. */
function listableContact(companyId: number): SQL {
  return and(
    eq(crmContacts.companyId, companyId),
    inArray(crmContacts.contactType, ['media', 'both']),
    sql`${crmContacts.isDeleted} IS NOT TRUE`,
    sql`coalesce(${crmContacts.email}, '') <> ''`,
  )!
}

const curatedWindowStart = sql`now() - make_interval(days => ${CURATED_SEND_WINDOW_DAYS})`

/** Curated journalist was emailed by this brand inside the 28-day window. */
function curatedRecentlySent(companyId: number): SQL {
  return sql`exists (
    select 1 from ${curatedJournalistSends}
    where ${curatedJournalistSends.companyId} = ${companyId}
      and ${curatedJournalistSends.curatedJournalistId} = ${curatedJournalists.id}
      and ${curatedJournalistSends.sentAt} > ${curatedWindowStart}
  )`
}

/** md5 of the normalized address; the key for pitch_sends and suppressions. */
export function emailMd5(email: string) {
  return createHash('md5').update(email.trim().toLowerCase()).digest('hex')
}

/**
 * SQL condition: the address is not in `suppressions` for this brand — neither
 * a global row (scope NULL / '' / 'all') nor one scoped to the brand's uuid.
 */
function notSuppressed(email: SQL, brandUuid: string | null): SQL {
  const brand = (brandUuid || '').replace(/-/g, '')
  return sql`not exists (
    select 1 from ${suppressions}
    where ${suppressions.email} = lower(trim(${email}))
      and (coalesce(${suppressions.scope}, '') in ('', 'all')
           or (${brand} <> '' and replace(${suppressions.scope}, '-', '') = ${brand}))
  )`
}

async function brandUuid(companyId: number) {
  const [row] = await db.select({ uuid: company.uuid }).from(company).where(eq(company.id, companyId))
  return row?.uuid ?? null
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/** The brand's default (lowest-id) user list; created if the brand has none. */
export async function getOrCreateDefaultMediaList(companyId: number, userId: number, companyName: string) {
  const existing = await db.query.pitchGroups.findFirst({
    where: and(activeListsFor(companyId), eq(pitchGroups.isCurated, false)),
    orderBy: [asc(pitchGroups.id)],
  })
  if (existing) return existing

  const [created] = await db.insert(pitchGroups).values({
    uuid: newUuid(),
    userId,
    coId: companyId,
    groupName: companyName.slice(0, MAX_LIST_NAME_LENGTH),
  }).returning()
  return created
}

export async function getMediaList(companyId: number, listUuid: string) {
  return db.query.pitchGroups.findFirst({
    where: and(activeListsFor(companyId), eq(pitchGroups.uuid, listUuid)),
  })
}

/** All of a brand's media lists with contact counts. Curated list first. */
export async function getBrandMediaLists(companyId: number): Promise<MediaListSummary[]> {
  const groups = await db.select().from(pitchGroups)
    .where(activeListsFor(companyId))
    .orderBy(desc(pitchGroups.isCurated), asc(pitchGroups.id))
  if (groups.length === 0) return []

  const ids = groups.map((g) => g.id)

  const userCounts = await db
    .select({ listId: mediaListMembers.pitchGroupId, count: sql<number>`count(*)::int` })
    .from(mediaListMembers)
    .innerJoin(crmContacts, eq(crmContacts.id, mediaListMembers.crmContactId))
    .where(and(inArray(mediaListMembers.pitchGroupId, ids), listableContact(companyId)))
    .groupBy(mediaListMembers.pitchGroupId)

  const curatedCounts = await db
    .select({ listId: curatedListMembers.pitchGroupId, count: sql<number>`count(*)::int` })
    .from(curatedListMembers)
    .where(inArray(curatedListMembers.pitchGroupId, ids))
    .groupBy(curatedListMembers.pitchGroupId)

  const counts = new Map<number, number>()
  for (const row of [...userCounts, ...curatedCounts]) counts.set(row.listId, Number(row.count))

  return groups.map((g) => ({
    id: g.id,
    uuid: g.uuid || '',
    name: g.groupName || 'Untitled list',
    description: g.description,
    isCurated: g.isCurated,
    contactCount: counts.get(g.id) ?? 0,
    createdAt: g.createdAt ? g.createdAt.toISOString() : null,
  }))
}

export async function createMediaList(companyId: number, userId: number, name: string, description?: string | null) {
  const [created] = await db.insert(pitchGroups).values({
    uuid: newUuid(),
    userId,
    coId: companyId,
    groupName: name.slice(0, MAX_LIST_NAME_LENGTH),
    description: description || null,
    isCurated: false,
  }).returning()
  return created
}

// ---------------------------------------------------------------------------
// User-list membership
// ---------------------------------------------------------------------------

/**
 * Add a brand's media contacts to one of its user lists. Contacts that don't
 * belong to the brand, aren't media contacts, are deleted, or have no email are
 * skipped. Returns how many were newly added.
 */
export async function addContactsToList(list: MediaList, companyId: number, contactUuids: string[]) {
  if (list.isCurated) throw new Error('The Newsworthy Curated list is read-only')
  if (contactUuids.length === 0) return { added: 0, skipped: 0 }

  const contacts = await db.select({ id: crmContacts.id }).from(crmContacts)
    .where(and(listableContact(companyId), inArray(crmContacts.uuid, contactUuids)))

  if (contacts.length === 0) return { added: 0, skipped: contactUuids.length }

  const inserted = await db.insert(mediaListMembers)
    .values(contacts.map((c) => ({ pitchGroupId: list.id, crmContactId: c.id })))
    .onConflictDoNothing()
    .returning({ id: mediaListMembers.id })

  return { added: inserted.length, skipped: contactUuids.length - inserted.length }
}

/** Add contacts by internal id (used right after creating them). */
export async function addContactIdsToList(listId: number, contactIds: number[]) {
  if (contactIds.length === 0) return
  await db.insert(mediaListMembers)
    .values(contactIds.map((id) => ({ pitchGroupId: listId, crmContactId: id })))
    .onConflictDoNothing()
}

export async function removeContactsFromList(list: MediaList, companyId: number, contactUuids: string[]) {
  if (list.isCurated) throw new Error('The Newsworthy Curated list is read-only')
  if (contactUuids.length === 0) return 0

  const contacts = await db.select({ id: crmContacts.id }).from(crmContacts)
    .where(and(eq(crmContacts.companyId, companyId), inArray(crmContacts.uuid, contactUuids)))
  if (contacts.length === 0) return 0

  const removed = await db.delete(mediaListMembers)
    .where(and(
      eq(mediaListMembers.pitchGroupId, list.id),
      inArray(mediaListMembers.crmContactId, contacts.map((c) => c.id)),
    ))
    .returning({ id: mediaListMembers.id })
  return removed.length
}

/** List uuids each contact belongs to (for showing list badges). */
export async function getListUuidsForContacts(contactIds: number[]) {
  const out = new Map<number, string[]>()
  if (contactIds.length === 0) return out
  const rows = await db
    .select({ contactId: mediaListMembers.crmContactId, listUuid: pitchGroups.uuid })
    .from(mediaListMembers)
    .innerJoin(pitchGroups, eq(pitchGroups.id, mediaListMembers.pitchGroupId))
    .where(and(inArray(mediaListMembers.crmContactId, contactIds), sql`${pitchGroups.isDeleted} IS NOT TRUE`))
  for (const r of rows) {
    if (!r.listUuid) continue
    out.set(r.contactId, [...(out.get(r.contactId) ?? []), r.listUuid])
  }
  return out
}

/** SQL condition: crm contact is on the given list. For filtering contact queries. */
export function contactOnList(listId: number): SQL {
  return sql`exists (
    select 1 from ${mediaListMembers}
    where ${mediaListMembers.pitchGroupId} = ${listId}
      and ${mediaListMembers.crmContactId} = ${crmContacts.id}
  )`
}

// ---------------------------------------------------------------------------
// Curated list (masked)
// ---------------------------------------------------------------------------

export interface CuratedContactView {
  /** curated_list_members.id — opaque to the user; not the journalist id. */
  id: number
  name: string
  publication: string | null
  /** Emailed by this brand in the last 28 days, so it will be skipped if sent now. */
  recentlyEmailed: boolean
}

/**
 * Curated list members for display. Never selects the email or any field that
 * could reveal it — keep it that way.
 */
export async function getCuratedListPage(
  list: MediaList,
  companyId: number,
  { page, perPage, query }: { page: number; perPage: number; query?: string },
) {
  if (!list.isCurated) throw new Error('Not a curated list')

  let where: SQL = eq(curatedListMembers.pitchGroupId, list.id)
  if (query) {
    where = and(where, or(
      ilike(curatedJournalists.name, `%${query}%`),
      ilike(curatedJournalists.publication, `%${query}%`),
    ))!
  }

  const items: CuratedContactView[] = await db
    .select({
      id: curatedListMembers.id,
      name: curatedJournalists.name,
      publication: curatedJournalists.publication,
      recentlyEmailed: sql<boolean>`${curatedRecentlySent(companyId)}`,
    })
    .from(curatedListMembers)
    .innerJoin(curatedJournalists, eq(curatedJournalists.id, curatedListMembers.curatedJournalistId))
    .where(where)
    .orderBy(asc(curatedJournalists.publication), asc(curatedJournalists.name))
    .limit(perPage)
    .offset((page - 1) * perPage)

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(curatedListMembers)
    .innerJoin(curatedJournalists, eq(curatedJournalists.id, curatedListMembers.curatedJournalistId))
    .where(where)

  const total = Number(countRow?.count || 0)
  return { items, total, page, perPage, totalPages: Math.max(1, Math.ceil(total / perPage)) }
}

// ---------------------------------------------------------------------------
// Release recipients
// ---------------------------------------------------------------------------

export interface UserListRecipient {
  crmContactId: number
  email: string
  md5: string
  firstName: string | null
  lastName: string | null
  pitchGroupId: number
}

export interface CuratedRecipient {
  curatedJournalistId: number
  email: string
  md5: string
  name: string
  pitchGroupId: number
}

/** The lists selected for a release that still belong to the brand. */
export async function getReleaseListSelection(prId: number, companyId: number) {
  return db
    .select({ id: pitchGroups.id, uuid: pitchGroups.uuid, isCurated: pitchGroups.isCurated })
    .from(releaseMediaLists)
    .innerJoin(pitchGroups, eq(pitchGroups.id, releaseMediaLists.pitchGroupId))
    .where(and(eq(releaseMediaLists.prId, prId), activeListsFor(companyId)))
}

/** Replace a release's list selection. Unknown/foreign list uuids are ignored. */
export async function setReleaseListSelection(prId: number, companyId: number, listUuids: string[]) {
  const lists = listUuids.length
    ? await db.select({ id: pitchGroups.id }).from(pitchGroups)
        .where(and(activeListsFor(companyId), inArray(pitchGroups.uuid, listUuids)))
    : []
  const keepIds = lists.map((l) => l.id)

  await db.transaction(async (tx) => {
    // Never touch rows the sender already processed.
    await tx.delete(releaseMediaLists).where(and(
      eq(releaseMediaLists.prId, prId),
      isNull(releaseMediaLists.sentAt),
      keepIds.length ? notInArray(releaseMediaLists.pitchGroupId, keepIds) : undefined,
    ))
    if (keepIds.length) {
      await tx.insert(releaseMediaLists)
        .values(keepIds.map((id) => ({ prId, pitchGroupId: id })))
        .onConflictDoNothing()
    }
  })
  return keepIds
}

async function userListRecipients(
  executor: Pick<typeof db, 'selectDistinctOn'>,
  companyId: number,
  listIds: number[],
  brand: string | null,
): Promise<UserListRecipient[]> {
  if (listIds.length === 0) return []
  const rows = await executor
    .selectDistinctOn([crmContacts.md5], {
      crmContactId: crmContacts.id,
      email: crmContacts.email,
      md5: crmContacts.md5,
      firstName: crmContacts.firstName,
      lastName: crmContacts.lastName,
      pitchGroupId: mediaListMembers.pitchGroupId,
    })
    .from(mediaListMembers)
    .innerJoin(crmContacts, eq(crmContacts.id, mediaListMembers.crmContactId))
    .where(and(
      inArray(mediaListMembers.pitchGroupId, listIds),
      listableContact(companyId),
      isNull(crmContacts.unsubscribeAt),
      isNull(crmContacts.bouncedAt),
      notSuppressed(sql`${crmContacts.email}`, brand),
    ))
    .orderBy(crmContacts.md5, asc(mediaListMembers.pitchGroupId))
  return rows
    .filter((r) => r.email && r.md5)
    .map((r) => ({ ...r, email: r.email!, md5: r.md5! }))
}

/**
 * Curated recipients for the given curated lists, excluding unsubscribed,
 * bounced, suppressed, recently emailed (28-day rule), and anyone already
 * reached through a user list for this release (`excludeMd5`).
 */
async function curatedRecipients(
  executor: Pick<typeof db, 'selectDistinctOn'>,
  companyId: number,
  listIds: number[],
  excludeMd5: Set<string>,
  brand: string | null,
): Promise<{ eligible: CuratedRecipient[]; total: number; recentlyEmailed: number }> {
  if (listIds.length === 0) return { eligible: [], total: 0, recentlyEmailed: 0 }
  const rows = await executor
    .selectDistinctOn([curatedJournalists.id], {
      curatedJournalistId: curatedJournalists.id,
      email: curatedJournalists.email,
      md5: curatedJournalists.emailMd5,
      name: curatedJournalists.name,
      pitchGroupId: curatedListMembers.pitchGroupId,
      unsubscribed: sql<boolean>`${curatedJournalists.unsubscribeAt} is not null or ${curatedJournalists.bouncedAt} is not null or not ${notSuppressed(sql`${curatedJournalists.email}`, brand)}`,
      recentlyEmailed: sql<boolean>`${curatedRecentlySent(companyId)}`,
    })
    .from(curatedListMembers)
    .innerJoin(curatedJournalists, eq(curatedJournalists.id, curatedListMembers.curatedJournalistId))
    .where(inArray(curatedListMembers.pitchGroupId, listIds))
    .orderBy(curatedJournalists.id)

  const eligible: CuratedRecipient[] = []
  let recentlyEmailed = 0
  for (const r of rows) {
    if (r.recentlyEmailed) { recentlyEmailed++; continue }
    if (r.unsubscribed || excludeMd5.has(r.md5)) continue
    eligible.push({ curatedJournalistId: r.curatedJournalistId, email: r.email, md5: r.md5, name: r.name, pitchGroupId: r.pitchGroupId })
  }
  return { eligible, total: rows.length, recentlyEmailed }
}

function splitLists(lists: { id: number; isCurated: boolean }[]) {
  return {
    userIds: lists.filter((l) => !l.isCurated).map((l) => l.id),
    curatedIds: lists.filter((l) => l.isCurated).map((l) => l.id),
  }
}

/** Counts for the Share step: who would receive the release if sent now. */
export async function previewRecipients(companyId: number, lists: { id: number; isCurated: boolean }[]) {
  const { userIds, curatedIds } = splitLists(lists)
  const brand = await brandUuid(companyId)
  const users = await userListRecipients(db, companyId, userIds, brand)
  const curated = await curatedRecipients(db, companyId, curatedIds, new Set(users.map((u) => u.md5)), brand)
  return {
    userRecipients: users.length,
    curatedRecipients: curated.eligible.length,
    curatedTotal: curated.total,
    curatedRecentlyEmailed: curated.recentlyEmailed,
    total: users.length + curated.eligible.length,
  }
}

/**
 * For the pitch sender. Resolves the release's unsent lists into a
 * de-duplicated recipient set and queues one pitch_sends row per address, all
 * in one transaction under a per-brand lock so the curated 28-day rule can't be
 * raced: each curated recipient also gets a curated_journalist_sends row.
 * Marks the lists processed (release_media_lists.sent_at). Addresses that
 * already have a pitch_sends row for this release are not queued again.
 * Returns the number of rows queued.
 */
export async function queueReleasePitches(prId: number, companyId: number) {
  const lists = (await getReleaseListSelection(prId, companyId))
  const pending = await db
    .select({ pitchGroupId: releaseMediaLists.pitchGroupId })
    .from(releaseMediaLists)
    .where(and(eq(releaseMediaLists.prId, prId), isNull(releaseMediaLists.sentAt)))
  const pendingIds = new Set(pending.map((p) => p.pitchGroupId))
  const todo = lists.filter((l) => pendingIds.has(l.id))
  if (todo.length === 0) return { queued: 0, users: 0, curated: 0 }

  const { userIds, curatedIds } = splitLists(todo)
  const brand = await brandUuid(companyId)

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${CURATED_SEND_LOCK_NS}, ${companyId})`)
    const users = await userListRecipients(tx, companyId, userIds, brand)
    const curated = (await curatedRecipients(tx, companyId, curatedIds, new Set(users.map((u) => u.md5)), brand)).eligible

    const rows: (typeof pitchSends.$inferInsert)[] = []
    const seen = new Set<string>()
    for (const u of users) {
      const md5 = emailMd5(u.email)
      if (seen.has(md5)) continue
      seen.add(md5)
      rows.push({
        prId, companyId, pitchGroupId: u.pitchGroupId, crmContactId: u.crmContactId,
        email: u.email.trim().toLowerCase(), emailMd5: md5, firstName: u.firstName?.slice(0, 64) || null,
      })
    }
    const curatedQueued: CuratedRecipient[] = []
    for (const c of curated) {
      const md5 = emailMd5(c.email)
      if (seen.has(md5)) continue
      seen.add(md5)
      curatedQueued.push(c)
      rows.push({
        prId, companyId, pitchGroupId: c.pitchGroupId, curatedJournalistId: c.curatedJournalistId,
        email: c.email.trim().toLowerCase(), emailMd5: md5, firstName: c.name.split(/\s+/)[0]?.slice(0, 64) || null,
      })
    }

    let queued = 0
    if (rows.length) {
      const inserted = await tx.insert(pitchSends).values(rows).onConflictDoNothing()
        .returning({ id: pitchSends.id, curatedJournalistId: pitchSends.curatedJournalistId })
      queued = inserted.length
      // 28-day log only for curated journalists actually queued now.
      const curatedNow = inserted.filter((r) => r.curatedJournalistId != null)
      if (curatedNow.length) {
        await tx.insert(curatedJournalistSends)
          .values(curatedNow.map((r) => ({ companyId, curatedJournalistId: r.curatedJournalistId!, prId })))
          .onConflictDoNothing()
      }
    }
    await tx.update(releaseMediaLists)
      .set({ sentAt: new Date() })
      .where(and(eq(releaseMediaLists.prId, prId), inArray(releaseMediaLists.pitchGroupId, todo.map((l) => l.id))))

    return { queued, users: users.length, curated: curatedQueued.length }
  })
}

/**
 * Put newly created/converted media contacts on the brand's default list so they
 * are reachable when a release is sent. No-op for advocate-only contacts.
 */
export async function ensureMediaContactsListed(
  co: { id: number; userId: number; companyName: string },
  contacts: { id: number; contactType: string | null; email: string | null }[],
) {
  const ids = contacts
    .filter((c) => (c.contactType === 'media' || c.contactType === 'both') && !!c.email)
    .map((c) => c.id)
  if (ids.length === 0) return
  const list = await getOrCreateDefaultMediaList(co.id, co.userId, co.companyName)
  await addContactIdsToList(list.id, ids)
}
