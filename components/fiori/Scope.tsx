/*
 * Tujuan: Pembungkus `.fiori` (font + token design system Fiori) untuk halaman yang sudah dimigrasi.
 * Caller: Halaman yang sudah dimigrasi ke Fiori; shell (SidebarLayout), AccessDenied, loading dashboard, toaster, panel SuPer AI, PWAInstallPrompt.
 * Dependensi: next/font/google (Inter, Geist Mono), app/fiori.css.
 * Main Functions: FioriScope, fioriClass.
 * Side Effects: Memuat font hanya di rute yang memakai FioriScope.
 */
import type { ReactNode } from "react";
import { Geist_Mono, Inter } from "next/font/google";

// Font variabel: bobot 550/650 di token butuh sumbu wght, jadi tanpa daftar `weight`. Inter: angka tabularnya rapat dan "1" tanpa kaki lebar.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const geistMono = Geist_Mono({ variable: "--font-geist-mono-fi", subsets: ["latin"], display: "swap" });

/** Kelas `.fiori` + variabel font, untuk elemen selain <div> (mis. bagian shell). */
export const fioriClass = `fiori ${inter.variable} ${geistMono.variable}`;

export function FioriScope({ children, className = "" }: { children: ReactNode; className?: string }) {
    return <div className={`${fioriClass} ${className}`}>{children}</div>;
}
