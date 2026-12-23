/*
 * Tujuan: Bagian yang dipakai semua layar Pelanggan 360: alamat API, kirim tindakan, format nilai, lencana kondisi, dan tautan toko.
 * Caller: Pelanggan, Cari, Tindak, Toko, Grup, Hasil. Dependensi: components/fiori, lib/pelanggan/aturan, lib/tampil. Main Functions: tindak, Lencana, Ket, alamatToko. Side Effects: HTTP (tindak).
 */
"use client";

import type { ReactNode } from "react";
import { StatusBadge, type Tone } from "@/components/fiori/core";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { KONDISI, type Kondisi } from "@/lib/pelanggan/aturan";
import { rupiah } from "@/lib/promo-ui";

export const URL_PEL = "/api/pelanggan";
export type Awal = { izin: string[]; divisi: string[]; sampai: string | null };
export const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_PEL, { aksi, ...isi });
export const rp = (n: number) => rupiah(Math.round(n));
export const angka = (n: number) => n.toLocaleString("id-ID");
export const alamatToko = (no: string) => `/pelanggan?no=${encodeURIComponent(no)}`;
export const NADA: Record<Kondisi, Tone> = { berisiko: "neg", perhatian: "warn", tidak_aktif: "neu", berkembang: "pos", stabil: "info", kurang: "neu" };
export const Lencana = ({ k }: { k: Kondisi }) => <StatusBadge tone={NADA[k]}>{KONDISI[k].label}</StatusBadge>;
/** Kalimat keterangan di bawah isi sel; `fi-codes` (huruf mesin) hanya untuk kode. */
export const Ket = ({ children }: { children: ReactNode }) => <span className="fi-small fi-muted" style={{ display: "block" }}>{children}</span>;
export const UL = { listStyle: "none", padding: 0, margin: 0 } as const;
