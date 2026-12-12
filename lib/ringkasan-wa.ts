/*
 * Tujuan: Ringkasan Form Kontrol harian lewat WhatsApp (owner 12 Des 2026: "jangan pagi, sore, setiap 04:30" = 16.30 WITA; dikirim ke GRUP
 *   WhatsApp tim yang diikuti nomor bot, bukan nomor pribadi) — bagian MURNI: jadwal, susunan pesan per tim SPV / per SM, urai daftar grup
 *   dari server WA (WAHA) di VPS.
 * Caller: lib/ringkasan-wa-db.ts, app/api/form-kontrol/ringkasan-wa/route.ts; uji lib/ringkasan-wa.test.ts.
 * Dependensi: tidak ada (Intl saja).
 * Main Functions: waktunyaKirim, susunPesanSpv, susunPesanSm, bacaGrupWa, tanggalWita, pukulWita.
 * Side Effects: tidak ada.
 */

/** Angka satu salesman pada satu tanggal (dari Form Kontrol, Form Tagihan, laporan kunjungan). */
export type BarisSales = {
    salesCode: string; salesName: string; spvName: string | null; smName: string | null;
    rute: number; dikunjungi: number; order: number; tidakOrder: number;
    tertagih: number; notaTertagih: number; tidakTertagih: number;
    formNota: number; formSisa: number; laporan: boolean;
};

const ZONA = "Asia/Makassar";
export const JAM_KIRIM = { jam: 16, menit: 30 } as const;

/** YYYY-MM-DD WITA. */
export const tanggalWita = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(d);

/**
 * Tanggal WITA yang ringkasannya jatuh tempo pada `kini`, atau null: Senin–Sabtu (hari JKS), sejak 16.30 WITA sampai akhir hari.
 * "Sudah dikirim hari ini" diputuskan pemanggil (klaim atomik di DB), bukan di sini.
 */
export function waktunyaKirim(kini: Date): string | null {
    const bagian = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: ZONA, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(kini).map((p) => [p.type, p.value]));
    if (bagian.weekday === "Sun") return null;
    const menit = Number(bagian.hour) * 60 + Number(bagian.minute);
    return menit >= JAM_KIRIM.jam * 60 + JAM_KIRIM.menit ? tanggalWita(kini) : null;
}

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const persen = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "-");
const tanggalPanjang = (ymd: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: ZONA })
    .format(new Date(`${ymd}T12:00:00+08:00`));
const jumlah = (xs: readonly BarisSales[], f: (b: BarisSales) => number) => xs.reduce((a, b) => a + f(b), 0);

/** Jam WITA "HH.mm" saat data diambil (kirim manual bisa di luar 16.30). */
export const pukulWita = (d: Date) => new Intl.DateTimeFormat("id-ID", { timeZone: ZONA, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d).replace(":", ".");

function kepala(tanggal: string, judul: string, pukul: string) {
    return [`*Ringkasan Form Kontrol*`, `${tanggalPanjang(tanggal)} · keadaan pukul ${pukul} WITA`, judul, ""];
}

/** Pesan grup satu tim SPV: per salesman (kunjungan, order, tagih vs Form Tagihan, laporan) + total + siapa yang belum. */
export function susunPesanSpv(tanggal: string, spv: string, baris: readonly BarisSales[], pukul = "16.30"): string {
    const urut = [...baris].sort((a, b) => a.salesName.localeCompare(b.salesName));
    const sm = [...new Set(urut.map((b) => b.smName).filter(Boolean))].join(", ");
    const isi = kepala(tanggal, `Tim ${spv}${sm ? ` · SM ${sm}` : ""}`, pukul);
    urut.forEach((b, i) => {
        isi.push(`${i + 1}. ${b.salesName}`);
        isi.push(`   Kunjungan ${b.dikunjungi}/${b.rute} · order ${b.order} · tidak order ${b.tidakOrder}`);
        if (b.formNota > 0 || b.tertagih > 0 || b.tidakTertagih > 0) {
            isi.push(`   Tagih ${rp(b.tertagih)} (${b.notaTertagih} nota)${b.formNota > 0 ? ` dari form ${b.formNota} nota ${rp(b.formSisa)}` : ""}`
                + (b.tidakTertagih > 0 ? ` · ${b.tidakTertagih} toko tidak tertagih` : ""));
        }
        isi.push(`   Laporan sore: ${b.laporan ? "terkirim" : "BELUM"}`);
    });
    if (urut.length === 0) isi.push("Tidak ada salesman berjadwal hari ini.");
    const r = jumlah(urut, (b) => b.rute), k = jumlah(urut, (b) => b.dikunjungi);
    isi.push("", `Total tim: kunjungan ${k}/${r} (${persen(k, r)}) · order ${jumlah(urut, (b) => b.order)} · tertagih ${rp(jumlah(urut, (b) => b.tertagih))}`);
    const belumMasuk = urut.filter((b) => b.rute > 0 && b.dikunjungi === 0).map((b) => b.salesName);
    const belumLapor = urut.filter((b) => b.dikunjungi > 0 && !b.laporan).map((b) => b.salesName);
    if (belumMasuk.length) isi.push(`Belum ada kunjungan: ${belumMasuk.join(", ")}`);
    if (belumLapor.length) isi.push(`Laporan belum dikirim: ${belumLapor.join(", ")}`);
    return isi.join("\n");
}

/** Pesan grup SM: satu baris per tim SPV di bawahnya + total. */
export function susunPesanSm(tanggal: string, sm: string, baris: readonly BarisSales[], pukul = "16.30"): string {
    // Kelompok per SPV tanpa beda huruf besar/kecil (nama tersimpan bisa "spv_neny" dan "SPV_NENY"); label = ejaan pertama.
    const tim = new Map<string, BarisSales[]>();
    const label = new Map<string, string>();
    for (const b of baris) {
        const k = (b.spvName ?? "").trim().toUpperCase();
        if (!label.has(k)) label.set(k, b.spvName?.trim() || "(tanpa SPV)");
        tim.set(k, [...(tim.get(k) ?? []), b]);
    }
    const isi = kepala(tanggal, `SM ${sm}`, pukul);
    for (const [spv, xs] of [...tim].map(([k, xs]) => [label.get(k)!, xs] as const).sort((a, b) => a[0].localeCompare(b[0]))) {
        const r = jumlah(xs, (b) => b.rute), k = jumlah(xs, (b) => b.dikunjungi);
        const lapor = xs.filter((b) => b.laporan).length;
        isi.push(`${spv}: ${xs.length} salesman · kunjungan ${k}/${r} (${persen(k, r)}) · order ${jumlah(xs, (b) => b.order)}`
            + ` · tertagih ${rp(jumlah(xs, (b) => b.tertagih))} · laporan ${lapor}/${xs.length}`);
    }
    const r = jumlah(baris, (b) => b.rute), k = jumlah(baris, (b) => b.dikunjungi);
    isi.push("", `Total: kunjungan ${k}/${r} (${persen(k, r)}) · order ${jumlah(baris, (b) => b.order)} · tertagih ${rp(jumlah(baris, (b) => b.tertagih))}`);
    return isi.join("\n");
}

/**
 * Daftar grup dari server WA. WAHA mengembalikan larik objek (WEBJS: id { _serialized } + name; GOWS: JID + Name) atau objek ber-kunci id
 * (NOWEB: subject), menurut mesinnya. Hanya id grup (@g.us) yang diambil; urut nama.
 */
export function bacaGrupWa(json: unknown): { id: string; nama: string }[] {
    const isi = Array.isArray(json) ? json : json && typeof json === "object" ? Object.entries(json as Record<string, unknown>)
        .map(([id, v]) => ({ id, ...(v && typeof v === "object" ? v : {}) })) : [];
    const keluar = new Map<string, string>();
    for (const g of isi as Record<string, unknown>[]) {
        const raw = (g?.id ?? g?.JID) as unknown;
        const id = typeof raw === "string" ? raw : raw && typeof raw === "object" ? String((raw as Record<string, unknown>)._serialized ?? "") : "";
        if (!id.endsWith("@g.us")) continue;
        const nama = String(g.name ?? g.subject ?? g.Name ?? (g.groupMetadata as Record<string, unknown> | undefined)?.subject ?? id);
        keluar.set(id, nama);
    }
    return [...keluar].map(([id, nama]) => ({ id, nama })).sort((a, b) => a.nama.localeCompare(b.nama));
}
