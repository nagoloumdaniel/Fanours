/** Seules les images envoyées par l'équipe sont servies ; les autres clés restent sans image. */
export const mediaUrl = (key: string | null | undefined): string | undefined =>
  key?.startsWith('media/') ? `/api/v1/${key}` : undefined;
