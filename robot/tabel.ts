/*
 * Tujuan: Baca tabel di halaman DMS principal berdasarkan JUDUL KOLOM, bukan posisi atau id elemen.
 * Caller: adaptor robot (cussons, bizom).
 * Dependensi: tidak ada untuk bagian murni; `bacaTabel` memakai Page Playwright.
 * Main Functions: petakan, angkaId, bacaTabel.
 * Side Effects: Tidak ada — hanya membaca DOM.
 *
 * Inilah yang membuat robot tahan terhadap perubahan kecil tampilan: kolom boleh pindah urutan, id boleh
 * berganti, tabel boleh pindah tempat. Yang TIDAK boleh berubah diam-diam adalah nama kolom yang dipakai —
 * kalau satu saja hilang, pembacaan berhenti dengan galat yang menyebut kolomnya, bukan menebak.
 */
import type { Page } from "@playwright/test";

export type Baris = Record<string, string>;

export const rapikan = (teks: string) => teks.replace(/\s+/g, " ").trim();
const kunci = (teks: string) => rapikan(teks).toLowerCase();

/** Judul + sel mentah -> baris berkunci nama kolom. Kolom `wajib` yang tidak ada = galat. */
export function petakan(judul: string[], baris: string[][], wajib: string[]): Baris[] {
    const letak = new Map(judul.map((nama, index) => [kunci(nama), index]));
    const hilang = wajib.filter((nama) => !letak.has(kunci(nama)));
    if (hilang.length) throw new Error(`Kolom ${hilang.join(", ")} tidak ada di tabel (judul yang terbaca: ${judul.map(rapikan).filter(Boolean).join(" | ")})`);
    return baris.filter((sel) => sel.length === judul.length).map((sel) => {
        const satu: Baris = {};
        for (const nama of wajib) satu[nama] = rapikan(sel[letak.get(kunci(nama)) as number]);
        return satu;
    });
}

/**
 * Angka tampilan Indonesia/DMS -> number: "IDR 1,454,238", "20.072", "213", "1.250,5".
 * Pemisah yang diikuti TEPAT tiga digit dibaca sebagai ribuan; selain itu desimal. Bukan angka = NaN, bukan nol.
 */
export function angkaId(teks: string): number {
    const bersih = teks.replace(/[^\d.,-]/g, "");
    if (!/\d/.test(bersih)) return Number.NaN;
    const tanpaRibuan = bersih.replace(/[.,](?=\d{3}(\D|$))/g, "");
    return Number(tanpaRibuan.replace(",", "."));
}

/**
 * Tabel TERDALAM di halaman yang punya satu baris memuat semua judul `wajib`. Mengembalikan baris-baris
 * sesudah baris judul itu yang jumlah selnya sama (baris pager/total otomatis tersisih).
 * `tandai` memberi tiap baris data atribut `data-robot-baris="<n>"` supaya adaptor bisa mengklik isinya.
 */
export async function bacaTabel(page: Page, wajib: string[], tandai = false): Promise<Baris[]> {
    const mentah = await page.evaluate(({ wajib: perlu, tandai: beriTanda }) => {
        const norm = (teks: string | null) => (teks ?? "").replace(/\s+/g, " ").trim().toLowerCase();
        const dicari = perlu.map(norm);
        let terbaik: { judul: string[]; data: HTMLTableRowElement[]; ukuran: number } | null = null;
        for (const tabel of Array.from(document.querySelectorAll("table"))) {
            const rows = Array.from(tabel.rows);
            const at = rows.findIndex((row) => {
                const sel = Array.from(row.cells).map((cell) => norm(cell.textContent));
                return dicari.every((nama) => sel.includes(nama));
            });
            if (at < 0) continue;
            const judul = Array.from(rows[at].cells).map((cell) => cell.textContent ?? "");
            const data = rows.slice(at + 1).filter((row) => row.cells.length === judul.length);
            const ukuran = (tabel.textContent ?? "").length;
            // Sebagian grid memisahkan judul ke tabel kembaran tanpa data: yang dipilih yang barisnya terbanyak,
            // dan di antara yang sama banyak, yang terkecil (paling dalam).
            if (terbaik && (terbaik.data.length > data.length || (terbaik.data.length === data.length && terbaik.ukuran <= ukuran))) continue;
            terbaik = { judul, data, ukuran };
        }
        if (!terbaik) return null;
        if (beriTanda) {
            document.querySelectorAll("[data-robot-baris]").forEach((lama) => lama.removeAttribute("data-robot-baris"));
            terbaik.data.forEach((row, index) => row.setAttribute("data-robot-baris", String(index)));
        }
        return { judul: terbaik.judul, baris: terbaik.data.map((row) => Array.from(row.cells).map((cell) => cell.textContent ?? "")) };
    }, { wajib, tandai });
    if (!mentah) throw new Error(`Tidak ada tabel dengan kolom ${wajib.join(", ")} di halaman ini`);
    return petakan(mentah.judul, mentah.baris, wajib);
}

/**
 * Sesudah tombol tulis ditekan dan muncul sesuatu yang BELUM dikenal robot (dialog konfirmasi, modal):
 * kumpulkan teks dan tombol yang terlihat supaya bentuknya bisa dipelajari. Tidak mengklik apa pun.
 */
export async function tampakDiLayar(page: Page): Promise<{ tombol: string[]; modal: string[] }> {
    return page.evaluate(() => {
        const terlihat = (el: Element) => (el as HTMLElement).offsetParent !== null;
        const teks = (el: Element) => ((el as HTMLInputElement).value || el.textContent || "").replace(/\s+/g, " ").trim();
        const tombol = Array.from(document.querySelectorAll("button, input[type=submit], input[type=button], a.btn"))
            .filter(terlihat).map(teks).filter((isi) => isi && isi.length < 40);
        const modal = Array.from(document.querySelectorAll(".modal, [role=dialog], .ui-dialog, .bootbox, .swal2-popup, div[id*=Popup], div[id*=popup], div[id*=Confirm]"))
            .filter(terlihat).map((el) => teks(el).slice(0, 400)).filter(Boolean);
        return { tombol: Array.from(new Set(tombol)), modal };
    });
}
