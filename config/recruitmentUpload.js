import { fileURLToPath } from "node:url";

export const recruitmentUploadDirectory = fileURLToPath(
  new URL("../uploads/recruitment/", import.meta.url)
);
