import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "StationChalu",
  description: "Takes a battery-swapping station from a fault report to a verified fix. All data is simulated.",
};
export const viewport: Viewport = { themeColor: "#2a1738" };

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
