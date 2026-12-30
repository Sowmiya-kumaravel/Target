// Vercel rejects request bodies over 4.5 MB, so uploads stay below that everywhere.
export const MAX_PROOF_MB = 4;

export const PROOF_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'],
  video: ['video/mp4', 'video/quicktime', 'video/webm'],
  pdf: ['application/pdf'],
};

export const acceptedTypes = (categories) => categories.flatMap((category) => PROOF_TYPES[category] ?? []);
