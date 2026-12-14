import { notFound } from "next/navigation";

export const metadata = {
  title: "사잇날 · 미리보기",
  robots: { index: false, follow: false },
};

export default async function PreviewPage() {
  if (process.env.NODE_ENV === "development") {
    const { Preview } = await import("../../components/preview/Preview");
    return <Preview />;
  }
  notFound();
}
