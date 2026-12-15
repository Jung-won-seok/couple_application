import type { Metadata, Viewport } from "next";
import "./globals.css";
import { MotionVisibility } from "../components/MotionVisibility";
export const metadata: Metadata = {
  applicationName: "사잇날",
  title: "사잇날 · 둘이 모은 날들",
  description: "둘이 계획하고 함께 기록하는 데이트 앨범",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icon-192.png",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "사잇날", statusBarStyle: "default" },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f8f8fc",
};
export default function Layout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>
        <MotionVisibility />
        {children}
      </body>
    </html>
  );
}
