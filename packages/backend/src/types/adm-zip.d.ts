declare module "adm-zip" {
  class AdmZip {
    constructor(input: Buffer);
    extractAllTo(targetPath: string, maintainEntryPath?: boolean): void;
  }

  export default AdmZip;
}
