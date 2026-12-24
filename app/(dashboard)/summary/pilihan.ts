/*
 * Tujuan: Pembantu murni isian layar Summary: memecah pilihan gabungan, menyatukan jawaban simpan dengan ketikan yang masuk sesudahnya,
 *   dan membaca angka serta daftar berpisah koma.
 * Caller: Summary.tsx, program/SummaryProgram.tsx, settings/page.tsx.
 * Dependensi: lib/angka-lokal. Main Functions: pecahPilihan, gabungTersimpan, bacaAngka, pisahKoma. Side Effects: tidak ada.
 */
import { parseLocaleNumber } from "@/lib/angka-lokal";

export type Opsi = { value: string; text: string };

/** "A & B" atau "A, B" → nama satu per satu. Nama master yang sendirinya memuat "&"/koma ("SMOOTH & SHINY") dikenali dulu, yang terpanjang menang. */
export function pecahPilihan(nilai: string, options: Opsi[]): string[] {
    const kenal = new Map(options.map((o) => [o.text.toUpperCase(), o.value]));
    const potong = nilai.split(/(\s*,\s*|\s+&\s+)/); // kata, pemisah, kata, …
    const hasil: string[] = [];
    for (let i = 0; i < potong.length;) {
        let n = potong.length;
        while (n > i + 1 && !kenal.has(potong.slice(i, n).join("").trim().toUpperCase())) n -= 2;
        const kata = potong.slice(i, n).join("").trim();
        if (kata) hasil.push(kenal.get(kata.toUpperCase()) ?? kata);
        i = n + 1;
    }
    return hasil;
}

/**
 * Baris yang tidak disentuh sejak dikirim memakai hasil server; yang disunting, ditambah, atau dihapus selagi menyimpan mengikuti layar.
 * Server boleh memecah satu baris jadi beberapa (satu per merek): pecahannya ikut masuk.
 */
export function gabungTersimpan<T extends { id: string }>(layar: T[], dikirim: T[], server: T[]): T[] {
    const kirim = new Map(dikirim.map((r) => [r.id, r])), kini = new Map(layar.map((r) => [r.id, r]));
    const lama = server.flatMap((r) => {
        if (!kirim.has(r.id)) return [r];
        const ada = kini.get(r.id);
        return ada ? [ada === kirim.get(r.id) ? r : ada] : [];
    });
    return [...lama, ...layar.filter((r) => !kirim.has(r.id))];
}

/** Teks isian → angka; kosong = null, bukan angka = NaN. Persen 0–100 dan tidak pernah berpemisah ribuan, jadi "5,125" = 5,125. */
export function bacaAngka(teks: string, satuan?: string): number | null {
    if (!teks.trim()) return null;
    if (satuan !== "%") return parseLocaleNumber(teks);
    const n = Number(teks.replace("%", "").trim().replace(",", "."));
    return n >= 0 && n <= 100 ? n : NaN;
}

export const pisahKoma = (teks: string) => teks.split(",").map((v) => v.trim()).filter(Boolean);
