import type { banners, company, contact, images } from '@/db/schema'

// Public shapes returned to agents. Numeric database ids are never exposed;
// everything is addressed by uuid.

export function brandView(co: typeof company.$inferSelect) {
  return {
    brand_uuid: co.uuid,
    name: co.companyName,
    website: co.website,
    logo_url: co.logoUrl,
    newsroom_uri: co.nrUri,
    newsroom_title: co.nrTitle,
    newsroom_description: co.nrDesc,
    address: {
      line1: co.addr1,
      line2: co.addr2,
      city: co.city,
      state: co.state,
      province: co.province,
      postal_code: co.postalCode,
      country_code: co.countryCode,
    },
    phone: co.phone,
    email: co.email,
    social: {
      linkedin_url: co.linkedinUrl,
      x_url: co.xUrl,
      youtube_url: co.youtubeUrl,
      instagram_url: co.instagramUrl,
      facebook_url: co.facebookUrl,
      tiktok_url: co.tiktokUrl,
    },
    blog_url: co.blogUrl,
    podcast_feed_url: co.podcastFeedUrl,
    google_drive_url: co.googleDriveUrl,
    dropbox_url: co.dropboxUrl,
    box_url: co.boxUrl,
    google_business_profile: co.gmb,
    agency: {
      name: co.agencyName,
      website: co.agencyWebsite,
      contact_name: co.agencyContactName,
      contact_phone: co.agencyContactPhone,
      contact_email: co.agencyContactEmail,
    },
  }
}

export function contactView(c: typeof contact.$inferSelect) {
  return {
    contact_uuid: c.uuid,
    name: c.name,
    title: c.title,
    email: c.email,
    phone: c.phone,
    is_primary: c.isPrimary,
  }
}

export function newsImageView(i: typeof images.$inferSelect) {
  return {
    image_uuid: i.uuid,
    kind: 'news' as const,
    url: i.url,
    alt_text: i.title,
    credit: i.imgCredits,
    width: i.width,
    height: i.height,
  }
}

export function socialImageView(b: typeof banners.$inferSelect) {
  return {
    image_uuid: b.uuid,
    kind: 'social' as const,
    url: b.url,
    alt_text: b.title,
    credit: b.imgCredits,
    width: b.width,
    height: b.height,
  }
}
