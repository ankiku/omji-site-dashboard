/**
 * Brand links displayed at the top of public client sharing URLs (/p/:slug and /p/:slug/ledger).
 * Individual projects can also override these from Edit Project settings.
 */
export const BRAND_LINKS = {
  instagram: 'https://www.instagram.com/omjiconstruction/',
  website: 'https://omjiconstruction.in/',
  googleBusiness: 'https://maps.app.goo.gl/2rfB3XnMxreSynEV7',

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
