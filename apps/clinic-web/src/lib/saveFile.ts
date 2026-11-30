/**
 * Hands a file the API returned as base64 to the browser as a download.
 *
 * Shared by the report PDF (D-029) and the patient import template (D-030). The object URL is
 * released straight after the click, so the file is not left in memory once saved.
 */
export const saveBase64File = (fileName: string, contentBase64: string, type: string): void => {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};
