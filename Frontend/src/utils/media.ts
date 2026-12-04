const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v|ogg)(?:$|[?#])/i;

export function isVideoUrl(url?: string | null): boolean {
  return Boolean(url && VIDEO_EXT_RE.test(url.trim()));
}

export function getPrimaryMedia(urls?: string[]): { url: string; isVideo: boolean } {
  const list = (urls ?? []).map((u) => u.trim()).filter(Boolean);
  if (list.length === 0) return { url: '', isVideo: false };
  const firstImage = list.find((u) => !isVideoUrl(u));
  if (firstImage) return { url: firstImage, isVideo: false };
  return { url: list[0], isVideo: isVideoUrl(list[0]) };
}

export function hasVideoMedia(urls?: string[]): boolean {
  return Boolean(urls?.some((u) => isVideoUrl(u)));
}

export function countMedia(urls?: string[]): { images: number; videos: number; total: number } {
  const list = (urls ?? []).map((u) => u.trim()).filter(Boolean);
  let videos = 0;
  for (const u of list) {
    if (isVideoUrl(u)) videos += 1;
  }
  return { images: list.length - videos, videos, total: list.length };
}
