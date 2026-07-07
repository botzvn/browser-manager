const jsonBody = (fields) => ({ contentType: "application/json", fields });

const profileInputFields = [
  { name: "id", type: "string", description: "ID tùy chọn; mặc định tự sinh UUID" },
  { name: "name", type: "string", description: "Tên profile" },
  { name: "os", type: "string", description: "Hệ điều hành giả lập" },
  { name: "browser", type: "object", description: "{ type }" },
  { name: "group", type: "object", description: "{ id }" },
  { name: "metadata", type: "object", description: "{ notes, tags }" },
  {
    name: "proxy",
    type: "object",
    description: "{ type, host, port, username, password, resetUrl }",
  },
  { name: "platform", type: "object", description: "{ url, tabs, username, password, twoFactor }" },
  { name: "fingerprint", type: "object", description: "Fingerprint overrides" },
  { name: "cookies", type: "object[]", description: "Danh sách cookie" },
  {
    name: "settings",
    type: "object",
    description: "{ startupArgs, resourceSavingMode, renderingMode, renderingStrategy, memoryMode }",
  },
];

const idParam = [{ name: "id", type: "string", required: true, description: "Profile ID" }];
const proxyIdParam = [{ name: "id", type: "string", required: true, description: "Proxy ID" }];
const groupIdParam = [{ name: "id", type: "string", required: true, description: "Group ID" }];

/** Canonical public v1 operation catalog used by OpenAPI and parity tests. */
export const externalApiOperations = [
  { method: "GET", path: "/profiles", description: "Lấy danh sách profile" },
  {
    method: "POST",
    path: "/profiles",
    description: "Tạo profile",
    successStatus: 201,
    requestBody: jsonBody(profileInputFields),
  },
  {
    method: "POST",
    path: "/profiles/create-and-start",
    description: "Tạo và khởi động profile",
    successStatus: 201,
    requestBody: jsonBody(profileInputFields),
  },
  { method: "GET", path: "/profiles/tags", description: "Lấy danh sách tag" },
  { method: "GET", path: "/profiles/trash", description: "Lấy profile trong thùng rác" },
  {
    method: "POST",
    path: "/profiles/status",
    description: "Lấy trạng thái nhiều profile",
    requestBody: jsonBody([{ name: "ids", type: "string[]", required: true, description: "Danh sách profile ID" }]),
  },
  {
    method: "GET",
    path: "/profiles/webgl-options",
    description: "Lấy WebGL options",
  },
  {
    method: "GET",
    path: "/profiles/:id",
    description: "Lấy chi tiết profile",
    pathParams: idParam,
  },
  {
    method: "PUT",
    path: "/profiles/:id",
    description: "Cập nhật profile",
    pathParams: idParam,
    requestBody: jsonBody(profileInputFields),
  },
  {
    method: "DELETE",
    path: "/profiles/:id",
    description: "Đưa profile vào thùng rác",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/restore",
    description: "Khôi phục profile",
    pathParams: idParam,
  },
  {
    method: "DELETE",
    path: "/profiles/:id/force",
    description: "Xóa vĩnh viễn profile",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/clear-data",
    description: "Xóa browser data",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/start",
    description: "Khởi động profile",
    pathParams: idParam,
  },
  { method: "POST", path: "/profiles/:id/stop", description: "Dừng profile", pathParams: idParam },
  {
    method: "GET",
    path: "/profiles/:id/status",
    description: "Lấy trạng thái profile",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/view/start",
    description: "Khởi động remote viewer",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/view/stop",
    description: "Dừng remote viewer",
    pathParams: idParam,
  },
  {
    method: "GET",
    path: "/profiles/:id/view/status",
    description: "Lấy trạng thái remote viewer",
    pathParams: idParam,
  },
  {
    method: "POST",
    path: "/profiles/:id/transfer-owner",
    description: "Chuyển owner của profile",
    pathParams: idParam,
    requestBody: jsonBody([{ name: "newOwnerId", type: "string", required: true, description: "Owner user ID mới" }]),
  },
  {
    method: "GET",
    path: "/profiles/:id/cdp",
    description: "Lấy CDP connection info",
    pathParams: idParam,
  },
  {
    method: "GET",
    path: "/profiles/:id/cdp/json/version",
    description: "CDP version metadata",
    pathParams: idParam,
  },
  {
    method: "GET",
    path: "/profiles/:id/cdp/json",
    description: "Danh sách CDP targets",
    pathParams: idParam,
  },
  {
    method: "GET",
    path: "/profiles/:id/cdp/json/list",
    description: "Danh sách CDP targets",
    pathParams: idParam,
  },

  { method: "GET", path: "/groups", description: "Lấy danh sách group" },
  {
    method: "POST",
    path: "/groups",
    description: "Tạo group",
    successStatus: 201,
    requestBody: jsonBody([
      { name: "name", type: "string", required: true, description: "Tên group" },
      { name: "color", type: "string", description: "Màu group" },
    ]),
  },
  { method: "PUT", path: "/groups/:id", description: "Cập nhật group", pathParams: groupIdParam },
  { method: "DELETE", path: "/groups/:id", description: "Xóa group", pathParams: groupIdParam },

  { method: "GET", path: "/proxy", description: "Lấy danh sách proxy" },
  {
    method: "POST",
    path: "/proxy",
    description: "Import proxy",
    successStatus: 201,
    requestBody: jsonBody([{ name: "proxies", type: "object[]", required: true, description: "Danh sách proxy" }]),
  },
  { method: "PUT", path: "/proxy/:id", description: "Cập nhật proxy", pathParams: proxyIdParam },
  { method: "DELETE", path: "/proxy/:id", description: "Xóa proxy", pathParams: proxyIdParam },
  { method: "POST", path: "/proxy/check", description: "Kiểm tra proxy" },
];
