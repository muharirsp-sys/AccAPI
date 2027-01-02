/*
 * Tujuan: Bentuk jawaban keahlian SuPer AI dan penulisnya (angka, rupiah, tanggal, jam WITA), dipakai semua pembaca data supaya bentuknya sama.
 * Caller: ./keahlian, ./kegiatan, ./kegiatan-db, ./toko, ./asisten (tipe). Dependensi: lib/form-kontrol/scope (cakupan akun). Main Functions: h, langsung, lingkup, angka, rupiah, tanggal, jamWita.
 * Side Effects: `lingkup` SELECT cakupan akun; selain itu murni.
 */
import { resolveScope } from "@/lib/form-kontrol/scope";
import type { Jawaban } from "./aturan";
import type { Akun, JejakJawaban } from "./db";
import type { Fakta } from "./jelaskan";

export type Konteks = { akun: Akun; tanya: string; nomor: string[]; halaman: string; /** Parameter alamat halaman; hanya petunjuk, izinnya diperiksa ulang. */ kueri: URLSearchParams; kini: Date };
export type Hasil = Pick<Jawaban, "kalimat" | "tautan" | "sumber" | "peringatan"> & Partial<Pick<Jawaban, "status" | "tabel" | "kandidat">> & JejakJawaban & { fakta?: Fakta };

export const angka = (n: number) => n.toLocaleString("id-ID"), rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const TGL = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const tanggal = (iso: string) => TGL.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
const JAM = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Makassar" });
export const jamWita = (d: Date) => `${JAM.format(d)} WITA`;
export const h = (kalimat: string[], x: Partial<Hasil> = {}): Hasil => ({ kalimat, tautan: [], sumber: [], peringatan: [], izin: [], cakupan: [], ...x });
export const langsung = (nama: string, kini: Date) => ({ nama, per: jamWita(kini) });
export const lingkup = (a: Akun) => resolveScope({ user: { id: a.id, name: a.nama, role: a.role } });
export const TANPA_SALES = "Akun Anda belum terhubung ke Sales mana pun, jadi datanya tidak bisa dibaca. Minta Admin memeriksa karyawan yang terhubung ke akun Anda di User dan Izin.";
