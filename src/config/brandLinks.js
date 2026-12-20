/**
 * Brand links displayed at the top of public client sharing URLs (/p/:slug and /p/:slug/ledger).
 * Replace the Instagram and Google My Business URLs below with your exact profile/share links.
 * Individual projects can also override these from Edit Project settings.
 */
export const BRAND_LINKS = {
  // TODO: Replace with your exact Instagram profile URL (e.g. 'https://www.instagram.com/yourhandle/')
  instagram: 'https://www.instagram.com/',

  // Matches the existing website domain referenced in PublicViewPage.jsx
  website: 'https://omjiconstruction.com',

  // TODO: Replace with your direct Google My Business link (e.g. 'https://g.page/r/YOUR_ID')
  googleBusiness: 'https://www.google.com/maps/search/?api=1&query=Omji+Construction+Jaipur',

  // Optional default WhatsApp contact number (digits with country code, e.g. '919929398279')
  whatsappNumber: '',
};

export function getBrandLinks(project) {
  const overrides = project?.socialLinks || {};
  return {
    instagram: overrides.instagram?.trim() || BRAND_LINKS.instagram,
    website: overrides.website?.trim() || BRAND_LINKS.website,
    googleBusiness: overrides.googleBusiness?.trim() || BRAND_LINKS.googleBusiness,
    whatsappNumber: (project?.managerPhone || BRAND_LINKS.whatsappNumber || '').replace(/[^\d]/g, ''),
  };
}
