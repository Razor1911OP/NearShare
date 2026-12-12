import type { StagedFile } from "@nearshare/shared/upload";

export function selectedFiles(files: FileList | File[]): StagedFile[] {
  return Array.from(files, (file) => ({ file, relativePath: file.webkitRelativePath || file.name }));
}

async function walk(entry: FileSystemEntry, parent = ""): Promise<StagedFile[]> {
  const relativePath = parent + entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    return [{ file, relativePath }];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: StagedFile[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return files;
    for (const child of batch) files.push(...await walk(child, relativePath + "/"));
  }
}

export async function droppedFiles(data: DataTransfer): Promise<StagedFile[]> {
  const entries = Array.from(data.items, (item) => item.webkitGetAsEntry?.()).filter((entry) => entry != null);
  if (!entries.length) return selectedFiles(data.files);
  return (await Promise.all(entries.map((entry) => walk(entry)))).flat();
}
