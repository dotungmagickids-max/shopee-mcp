import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The SDK uses Node APIs (Buffer, node-fetch fallback); keep it out of the bundle.
  serverExternalPackages: ["@congminh1254/shopee-sdk"],

  // Trang Sổ hàng xưởng cũ đã chuyển vào app quầy kho (nhóm Sản xuất).
  async redirects() {
    return [{ source: "/san-xuat", destination: "/kho#sx", permanent: false }];
  },

  // Bàn chăm khách: trình duyệt trong Zalo hay giữ bản trang cũ sau khi sửa giao diện → luôn hỏi lại máy chủ.
  async headers() {
    return [{ source: "/cham-khach/:path*", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] }, { source: "/cham-khach", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] }];
  },

  // OAuth discovery documents live under /.well-known; serve them from API routes.
  // Clients may append the resource path (e.g. /.well-known/oauth-protected-resource/api/mcp).
  async rewrites() {
    return [
      { source: "/kho", destination: "/kho/index.html" },
      // Trang Quản lý kho: đặt ngoài /kho để không dính bộ lưu sẵn (service worker) của trang quay đóng hàng.
      { source: "/quan-ly-kho", destination: "/quan-ly-kho/index.html" },
      // Trang Quản lý chất lượng CSKH (chỉ đọc).
      { source: "/cskh", destination: "/cskh/index.html" },
      // Trang cho xưởng: đơn đã nhận, tiến độ trả hàng, xưởng tự cập nhật. Mã truy cập riêng (XUONG_API_KEY).
      { source: "/xuong", destination: "/xuong/index.html" },
      // Trang Mẫu và media: chọn mẫu, hồ sơ mẫu, media cơ bản. Ba mã truy cập theo vai (MAU_*_KEY).
      { source: "/mau", destination: "/mau/index.html" },
      // Bàn chăm khách: AI soạn câu, người duyệt bấm Gửi / Soạn lại (đăng nhập tài khoản app "cskh").
      { source: "/cham-khach", destination: "/cham-khach/index.html" },
      { source: "/cham-khach/tong-ket", destination: "/cham-khach/tong-ket.html" },
      { source: "/cham-khach/luu", destination: "/cham-khach/luu.html" },
      // Bản thẻ dọc cũ (trước bố cục hộp thư), giữ để so sánh.
      { source: "/cham-khach/the-doc", destination: "/cham-khach/the-doc.html" },
      { source: "/.well-known/oauth-authorization-server", destination: "/api/oauth/metadata" },
      { source: "/.well-known/oauth-authorization-server/:path*", destination: "/api/oauth/metadata" },
      { source: "/.well-known/openid-configuration", destination: "/api/oauth/metadata" },
      { source: "/.well-known/oauth-protected-resource", destination: "/api/oauth/resource-metadata" },
      { source: "/.well-known/oauth-protected-resource/:path*", destination: "/api/oauth/resource-metadata" },
    ];
  },
};

export default nextConfig;
