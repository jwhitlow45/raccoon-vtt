/**
 * Starts the browser's own download, which streams to the disk: of a file this
 * page made, under `name`, or of one the server names. For a button that has
 * something to do first. A plain link would leave the page where the browser
 * shows the answer instead of saving it.
 */
export function startDownload(url: string, name = ""): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
}
