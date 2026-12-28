/*
 * Tujuan: Mengusulkan panduan dari kasus yang sudah selesai (owner Q745). Isinya disusun dulu dari catatan dan jawaban di kasus itu, lalu dirapikan pengusul.
 * Caller: ./Kasus (Rincian). Dependensi: POST /api/kasus aksi "panduan". Main Functions: Panduan (default). Side Effects: HTTP tulis (rancangan, belum berlaku).
 */
"use client";

import { useState } from "react";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { DIVISI } from "@/lib/kasus/aturan";
import type { RincianKasus } from "@/lib/kasus/db";
import { kirim } from "./Kasus";

const MAKS = 8000;
function susun(r: RincianKasus): string {
    const langkah = [...r.riwayat].reverse().filter((x) => x.isi && (x.jenis === "catatan" || x.jenis === "jawab_bantuan")).map((x) => x.isi);
    return [`Masalah: ${r.kasus.judul}`, "", "Penyebab:", "", "Cara menyelesaikan:", ...(langkah.length ? langkah.map((x, i) => `${i + 1}. ${x}`) : [""])].join("\n").slice(0, MAKS);
}
export default function Panduan({ r, onTutup, onSelesai }: { r: RincianKasus; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [judul, setJudul] = useState(r.kasus.judul.slice(0, 120)), [isi, setIsi] = useState(() => susun(r));
    return (
        <ConfirmDialog open onClose={onTutup} title="Usulkan panduan" confirmLabel="Kirim usulan" cancelLabel="Kembali" facts={[["Kasus", r.kasus.nomor], ["Bagian", DIVISI[r.kasus.divisi]]]} confirmDisabled={judul.trim().length < 5 ? "Judulnya minimal 5 huruf" : isi.trim().length < 20 ? "Isinya minimal 20 huruf" : undefined}
            onConfirm={async () => { await kirim("/api/kasus", { id: r.kasus.id, aksi: "panduan", judul: judul.trim(), isi: isi.trim() }); onSelesai(`Panduan dari ${r.kasus.nomor} diusulkan. Belum berlaku sampai disahkan penanggung jawab panduan.`); }}>
            <div className="grid gap-3">
                <FormField label="Judul" required>{(a) => <input {...a} className="fi-input" maxLength={120} value={judul} onChange={(e) => setJudul(e.target.value)} />}</FormField>
                <IsianPanjang label="Isi panduan" required baris={10} maks={MAKS} nilai={isi} onUbah={setIsi} help="Disusun dari catatan kasus. Rapikan supaya bisa diikuti orang lain, dan hapus nama toko atau orang yang tidak perlu." />
            </div>
        </ConfirmDialog>
    );
}
