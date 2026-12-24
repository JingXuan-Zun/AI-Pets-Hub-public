function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** What she (and the chat on the PC) reads about files sent from the phone: where they are now. */
export function phoneFilesNote(files: Array<{ name: string; path: string; size: number }>) {
  if (!files.length) return '';
  return ['（从手机发来的文件，已经存在这台电脑上：', ...files.map((file) => `${file.name}，${sizeText(file.size)}：${file.path}`), '）'].join('\n');
}
