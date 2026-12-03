/*
 * Tujuan: Robot Heinz menulis di Dome (owner 1 Des 2026: "robot yang kerjakan semuanya dari awal sampai masuk ke accurate"; 3 Des:
 *   "Pastikan bisa jalan ya"). Delapan langkah admin, urut: cek kredit -> alokasi (Auto Allocate) -> approve (nilai < Rp75.000 ditolak)
 *   -> buat load plan (semua SO, satu LP) -> pick list konsolidasi -> konfirmasi pick slip -> konfirmasi pick list (invoice terbit) ->
 *   despatch. Aturan owner 3 Des 2026: SO tanpa masalah kredit/stok langsung diproses; SO bermasalah KREDIT (layar Cek kredit) atau
 *   ada BARANG KURANG/KOSONG (kolom Kurang layar Approve) DITAHAN sampai admin memutus Lanjutkan/Batalkan sesudah sales membalas WA.
 *   Ekspor invoice -> Accurate tetap di lib/heinz-robot.
 * Caller: app/api/cron/dome-pantau (terjadwal), app/api/principal-order/dome/robot (layar: atur, jalankan sekarang, uji tanpa simpan,
 *   keputusan SO ditahan, No HP sales).
 * Dependensi: lib/dome651 (bacaDome, tulisDome, laluKeluar, cariForm, NO_SO), node:fs.
 * Main Functions: isianForm, isiKredit, isiAlokasi, isiApprove, isiLoadPlan, slotJatuhTempo, prosesDome, putaranProsesDome,
 *   bacaProses, aturProses, putuskanTahanan, simpanHpSales, pesanWaSales.
 * Side Effects: MENULIS DI DOME lewat tulisDome (hanya bila aktif / ditekan dari layar, dan tidak `kering`); menulis
 *   data/dome-robot/ (proses*.json(l), tertahan.json, keputusan/<jenis>-<soId>.json, keputusan-riwayat.jsonl, sales-hp.json).
 *
 * Aturan yang menentukan bentuk berkas ini:
 * - Isian = isian PERAMBAN: semua kontrol form urutan DOM (tanpa disabled/tanpa nama), lalu perubahan yang dibuat JS layar Dome
 *   persis (soCreditCheckSuccess.js selectAll, soAllocateSuccess.js autoAllocate, outLoadplanSuccess.js total berat/volume), dibaca
 *   1 Des 2026 dan terbukti diterima Dome hari itu (42 kredit, 10 alokasi, 49 approve, LP-21263/21264 sampai despatch).
 * - Berhasil = layar antrean dibaca ULANG dan dokumen yang dikirim sudah hilang darinya, bukan kode HTTP. Gagal = putaran berhenti
 *   di langkah itu (langkah sesudahnya bergantung padanya) dan galatnya tampil di layar Robot Heinz; putaran berikutnya membaca
 *   layar dari awal. Dome sendiri menolak ganda: dokumen yang sudah lewat satu langkah tidak tampil lagi di layar langkah itu.
 * - Gudang (langkah 5–8) mengerjakan SEMUA dokumen prinsipal Heinz di layarnya, termasuk yang dimulai admin: sesudah robot aktif,
 *   admin berhenti memproses Dome manual. Baris tanpa prinsipal Heinz (LP-21261 kosong, rute NONE) tidak disentuh.
 */
import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { GalatDome, NO_SO, REFRESH_LOADPLAN, TIDAK_PASTI, bacaDome, cariForm, laluKeluar, teks, tulisDome } from "@/lib/dome651";

type Isian = [string, string][];
type OpsiDome = Parameters<typeof bacaDome>[1];

/** Prinsipal yang dikerjakan robot di layar gudang (kolom Prinsipal). Nama lain = tidak disentuh. */
const PRINSIPAL = "PT Heinz ABC Indonesia";
/** Aturan owner: SO bernilai di bawah ini ditolak. Kolom Value layar Approve = nilai faktur sesudah barang kosong dipotong (10/10 SO "Kurang" 1 Des cocok dengan net_value invoice ±Rp1,11). */
export const BATAS_TOLAK = 75_000;
/** Alasan tolak Dome: 906 (Minimum invoice) = 9; 907 (Out of stock) = 10 untuk SO yang seluruh barangnya kosong (nilai 0) atau
 *  dibatalkan admin karena stok; layar Cek kredit: 803 (Outstanding Invoice) = 3 untuk SO kredit yang dibatalkan admin. */
const ALASAN_MINIMUM = "9", ALASAN_STOK_KOSONG = "10", ALASAN_KREDIT = "3";

/**
 * Aturan owner 3 Des 2026: SO tanpa masalah kredit/stok langsung diproses; SO bermasalah kredit (layar Cek kredit) atau ada barang
 * kurang/kosong (kolom "Kurang" layar Approve) DITAHAN — capture dikirim ke sales lewat WA dari layar Robot Heinz, sales membalas, admin
 * menekan Lanjutkan / Batalkan, robot mengerjakannya di putaran berikutnya.
 */
export type JenisTahan = "kredit" | "stok";
export type BarisKurang = { sku: string; asli: number; pesan: number; dapat: number; nama?: string };
export type Tahanan = { soId: string; so: string; jenis: JenisTahan; toko: string; sales: string; nilai: number; rincian: string[]; kurang?: BarisKurang[]; sejak?: string };
/** `toko`/`sales`/`nilai` = potret SO saat diputus, supaya layar tetap menampilkannya ("menunggu robot") walau daftar ditahan berubah. */
export type Keputusan = { soId: string; so: string; jenis: JenisTahan; aksi: "lanjut" | "batal"; oleh: string; waktu: string; toko?: string; sales?: string; nilai?: number };
/** Kunci keputusan: jenis + id SO Dome (satu SO bisa ditahan kredit lalu ditahan stok). */
export const kunciTahan = (jenis: JenisTahan, soId: string) => `${jenis}:${soId}`;
type PetaPutusan = ReadonlyMap<string, Keputusan>;
const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
/** ponytail: truk/supir tetap meniru kebiasaan admin (LP-21260..21262: dd1234/rijal, D001 = supir umum); jadikan isian layar bila owner minta. */
const TRUK = "dd1234", SUPIR = "rijal";
/** Batas dokumen per langkah gudang per putaran — penjaga putaran tanpa ujung bila layar Dome tidak berubah seperti seharusnya. */
const MAKS_PER_LANGKAH = 20;

// ---------- Isian form persis peramban ----------

const atribut = (tag: string, nama: string) => {
    const cocok = new RegExp(String.raw`\s${nama}\s*=\s*(["'])([\s\S]*?)\1`, "i").exec(tag);
    return cocok ? teks(cocok[2]) : null;
};
const punya = (tag: string, nama: string) => new RegExp(String.raw`\s${nama}(?:\s|=|/?>)`, "i").test(tag);
const kelas = (tag: string) => (atribut(tag, "class") ?? "").split(/\s+/);

export type AturanForm = {
    /** Tombol submit yang "ditekan" (wajib ada di form). */
    tombol: string;
    /** Nilai radio untuk grup `nama`; undefined = yang tercentang di HTML. Nilai yang tidak ada di grup = galat. */
    radio?: (nama: string) => string | undefined;
    /** Centang checkbox; undefined = seperti di HTML. */
    centang?: (nama: string, nilai: string) => boolean | undefined;
    /** Nilai select (sekaligus mengaktifkan select yang disabled, seperti JS layar); undefined = seperti di HTML. */
    pilih?: (nama: string) => string | undefined;
};

/** Pasangan [nama, nilai] yang dikirim peramban untuk `form`, urutan DOM. Gagal tertutup bila aturan menunjuk yang tidak ada. */
export function isianForm(form: string, aturan: AturanForm): Isian {
    const hasil: (Isian[number] | { radio: string })[] = [];
    const radio = new Map<string, { nilai: string | null; ada: Set<string> }>();
    let tombol = false;
    for (const [tag] of form.matchAll(/<input\b[^>]*>|<select\b[^>]*>[\s\S]*?<\/select>|<textarea\b[^>]*>[\s\S]*?<\/textarea>/gi)) {
        const buka = /^<\w+\b[^>]*>/.exec(tag)![0];
        const nama = atribut(buka, "name");
        if (!nama) continue;
        if (/^<select/i.test(tag)) {
            const dipilih = aturan.pilih?.(nama);
            if (dipilih === undefined && punya(buka, "disabled")) continue;
            const opsi = [...tag.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((o) => ({ nilai: atribut(` ${o[1]}`, "value") ?? teks(o[2]), terpilih: punya(` ${o[1]} `, "selected") }));
            if (dipilih !== undefined && !opsi.some((o) => o.nilai === dipilih)) throw new GalatDome(`Pilihan "${dipilih}" tidak ada di ${nama}; tata letak Dome berubah.`);
            hasil.push([nama, dipilih ?? (opsi.find((o) => o.terpilih) ?? opsi[0])?.nilai ?? ""]);
            continue;
        }
        if (punya(buka, "disabled")) continue;
        if (/^<textarea/i.test(tag)) { hasil.push([nama, teks(tag.replace(/^<textarea\b[^>]*>|<\/textarea>$/gi, ""))]); continue; }
        const tipe = (atribut(buka, "type") ?? "text").toLowerCase();
        const nilai = atribut(buka, "value") ?? (tipe === "checkbox" || tipe === "radio" ? "on" : "");
        if (tipe === "radio") {
            let grup = radio.get(nama);
            if (!grup) { grup = { nilai: null, ada: new Set() }; radio.set(nama, grup); hasil.push({ radio: nama }); }
            grup.ada.add(nilai);
            if (punya(buka, "checked")) grup.nilai = nilai;
            continue;
        }
        if (tipe === "checkbox") {
            if (aturan.centang?.(nama, nilai) ?? punya(buka, "checked")) hasil.push([nama, nilai]);
            continue;
        }
        if (["submit", "image", "button", "reset"].includes(tipe)) {
            if (tipe === "submit" && nama === aturan.tombol && !tombol) { hasil.push([nama, nilai]); tombol = true; }
            continue;
        }
        hasil.push([nama, nilai]);
    }
    if (!tombol) throw new GalatDome(`Tombol ${aturan.tombol} tidak ada di form; tata letak Dome berubah.`);
    return hasil.flatMap((satu): Isian => {
        if (Array.isArray(satu)) return [satu];
        const grup = radio.get(satu.radio)!;
        const mau = aturan.radio?.(satu.radio);
        if (mau !== undefined && !grup.ada.has(mau)) throw new GalatDome(`Pilihan "${mau}" tidak ada di ${satu.radio}; tata letak Dome berubah.`);
        const nilai = mau ?? grup.nilai;
        return nilai === null ? [] : [[satu.radio, nilai]];
    });
}

/**
 * Penyunting isian berdasarkan nama; nama yang tidak ada = galat (tata letak berubah), bukan diam-diam ditambah. Nama kembar = yang
 * PERTAMA, seperti jQuery('#id') di JS layar Dome (nama = id pada isian yang disunting).
 */
function penyunting(isian: Isian) {
    const posisi = new Map<string, number>();
    isian.forEach(([nama], index) => { if (!posisi.has(nama)) posisi.set(nama, index); });
    const index = (nama: string) => {
        const satu = posisi.get(nama);
        if (satu === undefined) throw new GalatDome(`Isian ${nama} tidak ada di form; tata letak Dome berubah.`);
        return satu;
    };
    return { ambil: (nama: string) => isian[index(nama)][1], ubah: (nama: string, nilai: string) => { isian[index(nama)][1] = nilai; } };
}

/** "1,671,659" -> 1671659 (stripFormat Dome). Bukan angka = galat, bukan nol. */
function angka(nilai: string, apa: string) {
    const hasil = Number(nilai.replace(/,/g, "").trim());
    if (!Number.isFinite(hasil)) throw new GalatDome(`${apa} berisi "${nilai.slice(0, 20)}", bukan angka; tata letak Dome berubah.`);
    return hasil;
}

/** toCurrencyFormat soCreditCheckSuccess.js: dibulatkan ke `presisi` desimal, tanpa pemisah ribuan. */
export function formatUang(jumlah: number, presisi: number) {
    let nilai = Number.isNaN(jumlah) ? 0 : jumlah;
    const minus = nilai < 0 ? "-" : "";
    const pembagi = 10 ** presisi;
    nilai = Math.abs(Math.round(nilai * pembagi) / pembagi);
    let s = String(nilai);
    if (!s.includes(".")) s += ".";
    let pecahan = s.slice(s.indexOf("."));
    while (pecahan.length - 1 < presisi) pecahan += "0";
    if (pecahan === ".") pecahan = "";
    return minus + s.slice(0, s.indexOf(".")) + pecahan;
}

const tagInput = (form: string) => [...form.matchAll(/<input\b[^>]*>/gi)].map((cocok) => cocok[0]);
const nilaiById = (form: string, id: string) => {
    const tag = tagInput(form).find((satu) => atribut(satu, "id") === id);
    if (!tag) throw new GalatDome(`Isian #${id} tidak ada di form; tata letak Dome berubah.`);
    return atribut(tag, "value") ?? "";
};
const nilaiIsianTersembunyi = (form: string, nama: string) => {
    const tag = tagInput(form).find((satu) => atribut(satu, "name") === nama);
    return tag ? atribut(tag, "value") : null;
};
const teksSpan = (form: string, id: string) => {
    const cocok = new RegExp(String.raw`<span\b[^>]*id=["']${id.replace(/[-]/g, "\\-")}["'][^>]*>([\s\S]*?)</span>`, "i").exec(form);
    if (!cocok) throw new GalatDome(`Kolom #${id} tidak ada di layar; tata letak Dome berubah.`);
    return teks(cocok[1]);
};

// ---------- 1. Cek kredit: Setujui Semua ----------

/**
 * Isian layar Cek kredit menurut keputusan admin (owner 3 Des 2026): SO yang diputus "lanjut" disetujui, "batal" ditolak (803), sisanya
 * DIBIARKAN (radio Biarkan bawaan) dan dikembalikan sebagai `tahan` beserta rincian kreditnya untuk capture ke sales. Perubahan JS
 * layar = handler radio approve soCreditCheckSuccess.js (jumlah berjalan per toko + saldo diskresi); radio reject tidak mengubah
 * apa pun selama line_receivables masih 0. Tanpa keputusan = `isian` kosong (tidak ada yang dikirim).
 */
export function isiKredit(form: string, putusan: PetaPutusan = new Map()) {
    const kosong = { isian: [] as Isian, lanjut: [] as Tahanan[], batal: [] as Tahanan[], tahan: [] as Tahanan[] };
    // Antrean kosong: Dome bisa menghilangkan tombol simpannya (terlihat di Alokasi, uji 3 Des) — kosong = tidak ada kerja, bukan galat.
    if (!/name=["']credit_check_/.test(form)) return kosong;
    const radioApprove = tagInput(form).filter((tag) => (atribut(tag, "name") ?? "").startsWith("credit_check_") && atribut(tag, "class") === "approve");
    const indexDari = (tag: string) => { const bagian = (atribut(tag, "name") ?? "").split("_"); return `${bagian[2]}_${bagian[3]}`; };
    const hasil = { ...kosong };
    const aksi = new Map<string, "lanjut" | "batal">(); // index -> keputusan
    for (const tag of radioApprove) {
        const index = indexDari(tag);
        const baris = index.split("-")[0];
        const soId = nilaiIsianTersembunyi(form, `sales_orders[${index}]`);
        const sel = new RegExp(String.raw`id=["']so_number_${index}["'][\s\S]*?</td>\s*<td\b[^>]*>([\s\S]*?)</td>`).exec(form);
        const awal = form.lastIndexOf("_first", form.indexOf(`so_number_${index}`));
        const toko = /<td\b[^>]*>[\s\S]*?<\/td>\s*<td\b[^>]*>([\s\S]*?)<\/td>/.exec(form.slice(awal))?.[1];
        const so = new RegExp(String.raw`>\s*(${NO_SO})\s*<`).exec(form.slice(form.indexOf(`so_number_${index}`), form.indexOf(`so_number_${index}`) + 300))?.[1];
        if (!soId || !sel || !so || !toko) throw new GalatDome(`Baris SO ${index} di layar Cek kredit tidak lengkap; tata letak Dome berubah.`);
        const satu: Tahanan = {
            soId, so, jenis: "kredit", toko: teks(toko.replace(/\(\s*<a[\s\S]*?<\/a>\s*\)/, "")), sales: teks(sel[1]),
            nilai: Math.abs(angka(nilaiById(form, `so_amount_${index}`), `Nilai ${so}`)),
            rincian: [["Batas kredit", "credit_limit"], ["Piutang", "receivables"], ["Terlambat", "overdue_amount"], ["Saldo kredit", "credit_balance"]]
                .map(([label, id]) => `${label} ${rp(angka(teksSpan(form, `${baris}_${id}`), `${label} ${so}`))}`),
        };
        const putus = putusan.get(kunciTahan("kredit", soId))?.aksi;
        if (putus) aksi.set(index, putus);
        (putus === "lanjut" ? hasil.lanjut : putus === "batal" ? hasil.batal : hasil.tahan).push(satu);
    }
    if (!aksi.size) return hasil;
    const isian = isianForm(form, {
        tombol: "process",
        radio: (nama) => { const putus = nama.startsWith("credit_check_") ? aksi.get(nama.slice("credit_check_".length)) : undefined; return putus === "lanjut" ? "approve" : putus === "batal" ? "reject" : undefined; },
        pilih: (nama) => { const id = /^rejection_reasons\[sales_order\]\[(\d+)\]$/.exec(nama)?.[1]; return id && hasil.batal.some((s) => s.soId === id) ? ALASAN_KREDIT : undefined; },
    });
    const { ambil, ubah } = penyunting(isian);
    for (const tag of radioApprove) {
        const index = indexDari(tag);
        if (aksi.get(index) !== "lanjut" || punya(tag, "checked")) continue;
        const baris = index.split("-")[0];
        const nilaiSo = Math.abs(angka(ambil(`so_amount_${index}`), `Nilai SO ${index}`));
        const limit = Math.abs(angka(teksSpan(form, `${baris}_credit_limit`), `Limit ${baris}`));
        const piutang = angka(teksSpan(form, `${baris}_receivables`), `Piutang ${baris}`);
        const berjalan = Math.abs(Number(ambil(`${baris}_retailer_receivables_sum`))) + nilaiSo;
        const presisi = Math.abs(Number(nilaiById(form, `${baris}_sell_precision`)));
        if (!Number.isFinite(berjalan) || !Number.isInteger(presisi)) throw new GalatDome(`Isian kredit toko ${baris} bukan angka; tata letak Dome berubah.`);
        ubah(`${index}_line_receivables`, String(nilaiSo));
        ubah(`${baris}_retailer_receivables_sum`, String(berjalan));
        ubah(`${baris}_retailer_discretionary_credit_balance`, formatUang(limit - (piutang + berjalan), presisi));
    }
    for (const s of hasil.batal) {
        if (!isian.some(([nama]) => nama === `rejection_reasons[sales_order][${s.soId}]`)) throw new GalatDome(`Pilihan alasan tolak ${s.so} tidak ada di layar Cek kredit; tata letak Dome berubah.`);
    }
    return { ...hasil, isian };
}

// ---------- 2. Alokasi: Auto Allocate ----------

/**
 * Isian layar Alokasi sesudah tombol Auto Allocate (soAllocateSuccess.js, dibaca 1 Des 2026): per produk (urut tampil), stok dibagi
 * ke baris SO urut tampil (yang lebih dulu dapat penuh), eaches dipecah dari UOM terbesar ke terkecil, lalu adjustStock
 * memperbarui previous_quantity dan stock_quantity_on_hand seperti di layar. `kurang` = baris yang dapat kurang dari pesanannya.
 */
export function isiAlokasi(html: string, form: string) {
    const so = [...new Set([...form.matchAll(new RegExp(String.raw`<td>\s*(${NO_SO})\b`, "g"))].map((cocok) => cocok[1]))];
    // Antrean kosong: layar Alokasi tanpa baris juga TANPA tombol "Alokasi" (uji tanpa menyimpan 3 Des 2026) = tidak ada kerja.
    if (!so.length && !/_ordered_quantity_/.test(form)) return { isian: [] as Isian, so, kurang: 0 };
    const json = /id=["']unit_of_measurement_raw_quantities["'][^>]*>([\s\S]*?)</.exec(html)?.[1];
    let uom: Record<string, Record<string, number>[]>;
    try { uom = JSON.parse(json ?? ""); } catch { throw new GalatDome("Data konfigurasi packing (unit_of_measurement_raw_quantities) tidak terbaca; tata letak Dome berubah."); }
    const isian = isianForm(form, { tombol: "allocate" });
    const { ambil, ubah } = penyunting(isian);
    const tag = tagInput(form);
    const namaId = new Map<string, string>(); // id kembar = yang PERTAMA, seperti $('id') di JS layar
    for (const satu of tag) { const id = atribut(satu, "id") ?? ""; if (!namaId.has(id)) namaId.set(id, atribut(satu, "name") ?? ""); }
    const lewatId = (id: string) => { const nama = namaId.get(id); if (!nama) throw new GalatDome(`Isian #${id} tidak ada di form alokasi; tata letak Dome berubah.`); return nama; };
    const nilai = (id: string) => ambil(lewatId(id));
    const isi = (id: string, baru: string) => ubah(lewatId(id), baru);
    const bulat = (s: string) => { const n = Number.parseInt(s, 10); if (Number.isNaN(n)) throw new GalatDome(`Isian alokasi "${s}" bukan bilangan; tata letak Dome berubah.`); return n; };
    const faktor = (kunci: string, urutan: number) => {
        const satu = uom[kunci]?.[urutan];
        const uomId = satu && Object.keys(satu);
        if (!uomId || uomId.length !== 1 || !(satu[uomId[0]] > 0)) throw new GalatDome(`Konfigurasi packing ${kunci} tidak dikenal; alokasi dihentikan.`);
        return { uomId: uomId[0], isi: satu[uomId[0]] };
    };

    // adjustStock + updateRemainingStock
    const setel = (idInput: string, jumlah: number) => {
        const bagian = idInput.split("_");
        const baris = bagian.slice(0, 4).join("_");
        const awalan = `${baris}_${bagian[4]}_${bagian[5]}`;
        const teksJumlah = /^\d+$/.test(String(jumlah)) ? String(Number.parseInt(String(jumlah), 10)) : "0"; // IsInteger: selain angka = 0
        isi(idInput, teksJumlah);
        const sebelum = bulat(nilai(`${awalan}_previous_quantity`));
        if (Number.parseInt(teksJumlah, 10) === sebelum) return;
        const urutan = bulat(nilai(`${awalan}_unit_of_measurement_index_key`));
        const uomId = nilai(`${awalan}_unit_of_measurement_id`);
        const isiUom = uom[nilai(`${baris}_packing_configuration_id`)]?.[urutan]?.[uomId];
        if (!(isiUom > 0)) throw new GalatDome(`Konfigurasi packing baris ${baris} tidak dikenal; alokasi dihentikan.`);
        const produk = nilai(`${baris}_product_id`);
        isi(`stock_quantity_on_hand_${produk}`, String(bulat(nilai(`stock_quantity_on_hand_${produk}`)) - (Number.parseInt(teksJumlah, 10) - sebelum) * isiUom));
        isi(`${awalan}_previous_quantity`, teksJumlah);
    };

    let kurang = 0;
    const alokasiProduk = (produk: string, stokAwal: number, jenis: string) => {
        let stok = stokAwal;
        for (const baris of tag.filter((satu) => kelas(satu).includes(`${jenis}_ordered_quantity_${produk}`))) {
            const id = atribut(baris, "id") ?? "";
            const pesan = bulat(atribut(baris, "value") ?? "");
            const sisa = stok - pesan;
            let dapat: number;
            if (sisa > 0) { dapat = pesan; stok = sisa; } else { dapat = stok; stok = 0; }
            if (dapat < pesan) kurang += 1;
            const kunci = nilai(`${id}_packing_configuration_id`);
            const banyak = uom[kunci]?.length ?? 0;
            if (!banyak) throw new GalatDome(`Konfigurasi packing ${kunci} tidak dikenal; alokasi dihentikan.`);
            for (let urutan = banyak - 1; urutan >= 0; urutan -= 1) {
                const { uomId, isi: per } = faktor(kunci, urutan);
                setel(`${jenis}_${id.split("_")[3]}_quantities_${uomId}_quantity`, Math.floor(dapat / per));
                dapat %= per;
            }
        }
        return stok;
    };
    for (const satu of tag.filter((t) => kelas(t).includes("original_stock_quantity_elements"))) {
        const produk = (atribut(satu, "id") ?? "").split("_")[5];
        const sisa = alokasiProduk(produk, bulat(atribut(satu, "value") ?? ""), "sales_order_items");
        alokasiProduk(produk, sisa, "transfer_order_items");
    }
    return { isian, so, kurang };
}

// ---------- 3. Approve: tolak < Rp75.000, setujui sisanya ----------

export type KeputusanSo = { id: string; so: string; nilai: number; alasan?: string };

/**
 * Isian layar Approve. SO TANPA barang kurang: bernilai < BATAS_TOLAK ditolak (906, atau 907 bila nilainya 0), selain itu disetujui.
 * SO dengan barang kurang/kosong (kolom "Kurang", owner 3 Des 2026): DITAHAN (Biarkan) dan dikembalikan sebagai `tahan` beserta baris
 * yang kurang — kecuali admin sudah memutus: "lanjut" = aturan biasa (tetap ditolak bila < BATAS_TOLAK), "batal" = tolak 907.
 */
export function isiApprove(form: string, batas = BATAS_TOLAK, putusan: PetaPutusan = new Map()) {
    const kosong = { isian: [] as Isian, setuju: [] as KeputusanSo[], tolak: [] as KeputusanSo[], tahan: [] as Tahanan[], tahanDiputus: [] as Tahanan[], diputus: [] as string[] };
    if (!/name=["']sales_orders\[\d+\]["']/.test(form)) return kosong; // antrean kosong
    const judul = [...form.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((cocok) => teks(cocok[1]));
    const kolomNilai = judul.indexOf("Value"), kolomSo = judul.indexOf("SO #");
    const kolomSales = judul.indexOf("Sales representative"), kolomToko = judul.indexOf("Retailer/Outlet");
    if (kolomNilai < 0 || kolomSo < 0 || kolomSales < 0 || kolomToko < 0) throw new GalatDome("Kolom Value / SO # / Sales representative / Retailer/Outlet tidak ada di layar Approve; tata letak Dome berubah.");
    const keputusan = new Map<string, KeputusanSo>();
    const tahan: Tahanan[] = [], tahanDiputus: Tahanan[] = [], diputus: string[] = [];
    const TOOLTIP = /<table\b[^>]*class=["']hide["'][^>]*>([\s\S]*?)<\/table>/gi;
    const KURANG = /<th\b[^>]*>\s*Confirm\s*<\/th>/i;
    for (const baris of form.split(/<tr\b[^>]*class=["']dataRow/i).slice(1)) {
        const id = /name=["']sales_orders\[(\d+)\]["']/.exec(baris)?.[1];
        if (!id) continue; // baris alasan tolak (tersembunyi) atau SO tanpa pilihan
        const tooltip = [...baris.matchAll(TOOLTIP)].map((cocok) => cocok[1]);
        // Tooltip dibuang supaya sel lurus dengan judul; tooltip "Kurang" diganti penanda supaya kolomnya bisa diperiksa.
        const selMentah = [...baris.replace(TOOLTIP, (_utuh, isi: string) => KURANG.test(isi) ? " §KURANG§ " : "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cocok) => cocok[1]);
        const sel = selMentah.map((isi) => teks(isi));
        const so = sel[kolomSo] ?? "";
        if (!new RegExp(`^${NO_SO}$`).test(so)) throw new GalatDome(`Kolom SO # baris ${id} berisi "${so.slice(0, 20)}"; tata letak Dome berubah.`);
        const nilai = angka(sel[kolomNilai] ?? "", `Value ${so}`);
        const aturan = nilai < batas ? { alasan: nilai === 0 ? ALASAN_STOK_KOSONG : ALASAN_MINIMUM } : {};
        // Kolom "Kurang" = sel tepat sebelum radio Setuju (dibaca 1 Des 2026): tooltip bertabel SKU | Asli | Order | Confirm + "X", atau
        // kosong. Terisi tanpa tabel yang terbaca = tata letak berubah -> berhenti (gagal tertutup: SO kurang tidak boleh lolos tanpa keputusan).
        const kolomKurang = selMentah.findIndex((isi) => /name=["']sales_orders\[\d+\]["'][^>]*value=["']approve["']/.test(isi)) - 1;
        if (kolomKurang < 0) throw new GalatDome(`Pilihan Setuju ${so} tidak ada di layar Approve; tata letak Dome berubah.`);
        const tabelKurang = tooltip.find((isi) => KURANG.test(isi));
        if (Boolean(tabelKurang) !== selMentah[kolomKurang].includes("§KURANG§") || (!tabelKurang && sel[kolomKurang] !== "")) {
            throw new GalatDome(`Kolom Kurang ${so} berisi "${sel[kolomKurang].slice(0, 20)}" yang tidak terbaca; tata letak Dome berubah, robot berhenti.`);
        }
        if (!tabelKurang) { keputusan.set(`sales_orders[${id}]`, { id, so, nilai, ...aturan }); continue; }
        const kurang = [...tabelKurang.matchAll(/<tr>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/gi)]
            .map((cocok) => ({ sku: teks(cocok[1]), asli: angka(teks(cocok[2]), `Asli ${so}`), pesan: angka(teks(cocok[3]), `Order ${so}`), dapat: angka(teks(cocok[4]), `Confirm ${so}`) }));
        if (!kurang.length) throw new GalatDome(`Rincian barang kurang ${so} tidak terbaca; tata letak Dome berubah.`);
        const satu: Tahanan = { soId: id, so, jenis: "stok", toko: sel[kolomToko] ?? "", sales: sel[kolomSales] ?? "", nilai, kurang,
            rincian: [`Nilai sesudah barang kurang ${rp(nilai)}${nilai < batas ? " (di bawah Rp75.000: bila dilanjutkan tetap ditolak)" : ""}`] };
        const putus = putusan.get(kunciTahan("stok", id))?.aksi;
        if (!putus) { tahan.push(satu); continue; }
        tahanDiputus.push(satu);
        diputus.push(kunciTahan("stok", id));
        keputusan.set(`sales_orders[${id}]`, { id, so, nilai, ...(putus === "batal" ? { alasan: ALASAN_STOK_KOSONG } : aturan) });
    }
    if (!keputusan.size) return { ...kosong, tahan };
    const isian = isianForm(form, {
        tombol: "process",
        radio: (nama) => { const k = keputusan.get(nama); return k ? (k.alasan ? "reject" : "approve") : undefined; },
        pilih: (nama) => { const id = /^rejection_reasons\[sales_order\]\[(\d+)\]$/.exec(nama)?.[1]; return id ? keputusan.get(`sales_orders[${id}]`)?.alasan : undefined; },
    });
    const semua = [...keputusan.values()];
    for (const k of semua.filter((satu) => satu.alasan)) {
        if (!isian.some(([nama]) => nama === `rejection_reasons[sales_order][${k.id}]`)) throw new GalatDome(`Pilihan alasan tolak ${k.so} tidak ada di layar; tata letak Dome berubah.`);
    }
    return { isian, setuju: semua.filter((k) => !k.alasan), tolak: semua.filter((k) => k.alasan), tahan, tahanDiputus, diputus };
}

// ---------- 4. Buat load plan: semua SO, satu LP ----------

/** Isian Buat load plan untuk SEMUA SO di layar (kebiasaan admin). Transfer order tidak dicentang (belum pernah terlihat). */
export function isiLoadPlan(form: string) {
    const to = new Set([...form.matchAll(/name=["']transferOrderDeliveryMethods\[(\d+)\]/g)].map((cocok) => cocok[1])).size;
    if (!/name=["']salesOrderDeliveryMethods\[/.test(form)) return { isian: [] as Isian, so: [] as string[], id: [] as string[], to }; // antrean kosong
    const isian = isianForm(form, { tombol: "create", centang: (nama) => nama.startsWith("salesOrderDeliveryMethods[") ? true : nama.startsWith("transferOrderDeliveryMethods[") ? false : undefined });
    const { ambil, ubah } = penyunting(isian);
    const nomor = new Map([...form.matchAll(new RegExp(String.raw`soView/id/(\d+)["'][^>]*>\s*(${NO_SO})`, "g"))].map((cocok) => [cocok[1], cocok[2]]));
    const semuaMetode = isian.flatMap(([nama]) => /^salesOrderDeliveryMethods\[(\d+)\]/.exec(nama)?.[1] ?? []);
    const id = [...new Set(semuaMetode)];
    // Selalu satu cara kirim per SO ([id][1]) sampai 1 Des; lebih dari satu = admin harus memilih, robot tidak menebak.
    if (semuaMetode.length !== id.length) throw new GalatDome("Ada SO dengan lebih dari satu cara kirim di layar load plan; robot berhenti, pilih manual di Dome.");
    let berat = 0, volume = 0;
    for (const satu of id) { berat += Number.parseFloat(ambil(`soWeight[${satu}]`)); volume += Number.parseFloat(ambil(`soVolume[${satu}]`)); }
    if (!Number.isFinite(berat) || !Number.isFinite(volume)) throw new GalatDome("Berat/volume SO di layar load plan bukan angka; tata letak Dome berubah.");
    ubah("truck", TRUK);
    ubah("driver", SUPIR);
    ubah("totalWeight", String(Math.max(berat, 0)));
    ubah("totalVolume", String(Math.max(volume, 0)));
    return { isian, so: id.map((satu) => nomor.get(satu) ?? `SO id ${satu}`), id, to };
}

// ---------- 5–8. Gudang: satu dokumen per simpanan ----------

/** Dokumen gudang di form: nilai checkbox `nama` pada baris yang prinsipalnya Heinz, beserta teks barisnya (nomor LP/PL). */
function dokumenGudang(form: string, nama: RegExp) {
    return form.split(/<tr\b/i).slice(1).flatMap((baris) => {
        const tag = tagInput(baris).find((satu) => nama.test(atribut(satu, "name") ?? ""));
        if (!tag) return [];
        const isi = teks(`<tr${baris}`.replace(/<[^>]*>/g, " ")); // sel dipisah spasi: "LP-900</a></td><td>03.12" bukan "LP-90003.12"
        return [{ nilai: atribut(tag, "value") ?? "", nama: atribut(tag, "name") ?? "", heinz: isi.includes(PRINSIPAL), label: /\b(?:LP|PL)-\d+/.exec(isi)?.[0] ?? `#${atribut(tag, "value")}` }];
    });
}

/** Satu langkah gudang: layar `jalur`, form `tujuan`, satu dokumen (checkbox `centang`) per simpanan lewat `tombol`. */
type Gudang = { kode: string; judul: string; tujuan: string; jalur: string; centang: RegExp; tombol: string; pilih?: Record<string, string> };
const GUDANG: Gudang[] = [
    { kode: "picklist", judul: "Buat pick list", tujuan: "pickReleaseLP", jalur: "/warehouseOutbound/outPickrelease?principal_id=1&Refresh=Refresh",
        centang: /^loadPlans\[\d+\]$/, tombol: "pickStrategyConsolidatedPicks", pilih: { type: "8" } },
    { kode: "pickslip", judul: "Konfirmasi pick slip", tujuan: "confirmPickSlip", jalur: "/warehouseOutbound/outPicking", centang: /^pickSlipIds\[\]$/, tombol: "confirm" },
    { kode: "picklist-ok", judul: "Konfirmasi pick list", tujuan: "confirmPickList", jalur: "/warehouseOutbound/outPickingConfirm", centang: /^pickListId\[\]$/, tombol: "confirm" },
    { kode: "despatch", judul: "Despatch load plan", tujuan: "despatchLP", jalur: "/warehouseOutbound/outDespatch?principal_id=1&refresh=Refresh", centang: /^loadPlans\[\]$/, tombol: "despatch" },
];


// ---------- Putaran ----------

export type LangkahProses = { kode: string; judul: string; dokumen: string[]; tolak?: string[]; catatan?: string; galat?: string };
/**
 * `macet` = simpanan yang tidak terbukti (lihat GalatMacet): robot berhenti total sampai manusia menekan Lanjutkan. `tahan` = SO yang
 * ditahan menunggu jawaban sales (layar Cek kredit + kolom Kurang layar Approve) pada putaran ini; `diputus` = kunci keputusan admin
 * yang sudah dikerjakan DAN terbukti di layar.
 */
export type HasilProses = { waktu: string; slot: string | null; semua: boolean; kering: boolean; langkah: LangkahProses[]; berhenti?: string; macet?: string;
    tahan?: Tahanan[]; diputus?: string[] };

const AWAL = new Set(["kredit", "alokasi", "approve", "loadplan"]);
const aksiForm = (form: string) => (atribut(/^<form\b[^>]*>/i.exec(form)?.[0] ?? "", "action") ?? "").replace(/^\/dome651\.php/, "");
const pesanGalat = (galat: unknown) => galat instanceof Error ? galat.message : String(galat);
/** Nama isian di form (kutip tunggal/ganda), untuk membuktikan dokumen sudah hilang dari layar. */
const adaIsian = (form: string, nama: string) => new RegExp(String.raw`name=["']${nama.replace(/[[\]]/g, "\\$&")}`).test(form);

/**
 * Simpanan yang SUDAH dikirim tetapi tidak terbukti: Dome menjawab tidak pasti (waktu habis/galat server), layar tidak bisa dibaca
 * ulang, atau dokumennya masih tampil. Mengulangnya bisa menggandakan tindakan yang tidak bisa dibatalkan (load plan, invoice), jadi
 * robot berhenti TOTAL dan tidak berjalan lagi sampai manusia memeriksa layar Dome lalu menekan Lanjutkan.
 */
class GalatMacet extends GalatDome {}

/**
 * Satu putaran tulis. Langkah 1–3 (kredit, alokasi, approve) tiap putaran: SO tanpa masalah langsung jalan, keputusan admin atas SO
 * yang ditahan dikerjakan secepatnya (owner 3 Des 2026). `semua` = langkah 4 (load plan) ikut — jam terjadwal / tombol layar; gudang
 * 5–8 selalu (menuntaskan LP yang sudah ada), juga bila 1–4 gagal membaca. `putusan` = keputusan admin Lanjutkan/Batalkan per SO
 * ditahan. `kering` = baca dan susun isian saja, tidak ada yang dikirim (uji dari layar). `boleh` = dibaca di dalam antrean sesi
 * sebelum tiap langkah dan tiap dokumen gudang: saklar dimatikan / robot macet (juga oleh putaran lain) = berhenti. `penanda` =
 * catatan tulis-dulu: dipasang SEBELUM simpanan dikirim, dilepas sesudah terbukti; yang tertinggal (server mati di tengah) dibaca
 * `boleh` putaran berikutnya sebagai macet.
 */
export async function prosesDome(opsi: { semua: boolean; kering?: boolean; slot?: string | null; boleh?: () => Promise<boolean>;
    penanda?: (langkah: string | null) => Promise<void>; putusan?: PetaPutusan | (() => Promise<PetaPutusan>) } & OpsiDome): Promise<HasilProses> {
    const kering = Boolean(opsi.kering);
    // Keputusan dibaca DI DALAM antrean sesi, tepat sebelum layar kredit/approve disusun: Urungkan yang ditekan selama putaran menunggu
    // giliran tetap dihormati (temuan tinjauan 3 Des).
    const bacaPutusanKini = async (): Promise<PetaPutusan> => typeof opsi.putusan === "function" ? opsi.putusan() : opsi.putusan ?? new Map();
    const hasil: HasilProses = { waktu: new Date().toISOString(), slot: opsi.slot ?? null, semua: opsi.semua, kering, langkah: [], tahan: [], diputus: [] };
    const berhenti: string[] = [];
    let langkahKini = "";
    const masihBoleh = async () => {
        if (opsi.boleh && !(await opsi.boleh())) throw new GalatDome("Robot Dome dimatikan atau berhenti total di tengah putaran; sisanya tidak dijalankan.");
    };
    const bacaForm = async (jalur: string, tujuan: string, refresh?: URLSearchParams) => {
        const html = await bacaDome(jalur, opsi, refresh);
        const form = cariForm(html, tujuan);
        if (!form) throw new GalatDome(`Form ${tujuan} tidak ada di layar ${jalur.split("?")[0]}; tata letak Dome berubah atau bukan halaman Dome.`);
        return { html, form };
    };
    /** Kirim lalu baca ulang. Semua yang terjadi SESUDAH request dikirim dan tidak terbukti = GalatMacet. */
    const simpan = async (form: string, isian: Isian, bacaLagi: () => Promise<string>, masihAda: (formBaru: string) => string[]) => {
        if (kering) return;
        await opsi.penanda?.(langkahKini);
        try {
            await tulisDome(aksiForm(form), isian, opsi);
        } catch (galat) {
            if (galat instanceof GalatDome && galat.status === TIDAK_PASTI) throw new GalatMacet(galat.message);
            await opsi.penanda?.(null);
            throw galat; // ditolak sebelum diproses (sesi habis, alamat/sesi tidak sah): tidak ada yang tersimpan
        }
        let sisa: string[];
        try {
            sisa = masihAda(await bacaLagi());
        } catch (galat) {
            throw new GalatMacet(`Sudah dikirim, tetapi layar tidak bisa dibaca ulang untuk membuktikannya: ${pesanGalat(galat)}`);
        }
        if (sisa.length) throw new GalatMacet(`Sudah disimpan tetapi masih tampil di layar Dome: ${sisa.slice(0, 10).join(", ")}${sisa.length > 10 ? ` (+${sisa.length - 10})` : ""}.`);
        await opsi.penanda?.(null);
    };
    const langkah = async (kode: string, judul: string, kerja: (catat: LangkahProses) => Promise<void>) => {
        if (hasil.macet) throw new GalatMacet(hasil.macet);
        await masihBoleh();
        langkahKini = judul;
        const catat: LangkahProses = { kode, judul, dokumen: [] };
        hasil.langkah.push(catat);
        try {
            await kerja(catat);
        } catch (galat) {
            catat.galat = pesanGalat(galat);
            if (galat instanceof GalatMacet) hasil.macet = `${judul}: ${catat.galat}`;
            throw galat;
        }
    };
    /** Langkah berurutan; galat menghentikan bagian ini saja (bagian gudang tetap jalan kecuali robot macet). */
    const bagian = async (kerja: () => Promise<void>) => {
        try { await kerja(); } catch (galat) { berhenti.push(pesanGalat(galat)); }
    };

    await laluKeluar(opsi, async () => {
        await bagian(async () => {
            const KREDIT = "/accountsApproval/creditCheckView?company_principal=1_1&filter_option=-1&sales_representative=-1&Refresh=Refresh";
            await langkah("kredit", "Cek kredit", async (catat) => {
                const { form } = await bacaForm(KREDIT, "creditCheckUpdate");
                const { isian, lanjut, batal, tahan } = isiKredit(form, await bacaPutusanKini());
                // Uji kering tidak mengerjakan keputusan: SO yang sudah diputus tetap di daftar ditahan (status "menunggu robot").
                hasil.tahan!.push(...tahan, ...(kering ? [...lanjut, ...batal] : []));
                if (tahan.length) catat.catatan = `${tahan.length} SO ditahan menunggu jawaban sales (masalah kredit)`;
                if (!lanjut.length && !batal.length) return;
                catat.dokumen = lanjut.map((s) => s.so);
                catat.tolak = batal.map((s) => `${s.so} (dibatalkan admin)`);
                const dikirim = [...lanjut, ...batal];
                await simpan(form, isian, async () => (await bacaForm(KREDIT, "creditCheckUpdate")).form,
                    (baru) => dikirim.filter((s) => new RegExp(String.raw`name=["']sales_orders\[[^\]]+\]["'][^>]*value=["']${s.soId}["']`).test(baru)).map((s) => s.so));
                if (!kering) hasil.diputus!.push(...dikirim.map((s) => kunciTahan("kredit", s.soId)));
            });
            const ALOKASI = "/administrationSales/soAllocate?company_principal=1_1&gotprinc=Refresh";
            await langkah("alokasi", "Alokasi SO", async (catat) => {
                const { html, form } = await bacaForm(ALOKASI, "allocateSO");
                const { isian, so, kurang } = isiAlokasi(html, form);
                if (!so.length) return;
                catat.dokumen = so;
                if (kurang) catat.catatan = `${kurang} baris barang tidak cukup stok (dikirim sebagian atau tidak sama sekali)`;
                await simpan(form, isian, async () => (await bacaForm(ALOKASI, "allocateSO")).form,
                    (baru) => so.filter((nomor) => new RegExp(String.raw`<td>\s*${nomor}\b`).test(baru)));
            });
            const APPROVE = "/administrationSales/soApprove?company_principal=1_1&sales_representative=-1&transaction_type=-1&retailer_status=&refresh=Refresh";
            await langkah("approve", "Approve SO", async (catat) => {
                const { form } = await bacaForm(APPROVE, "approveSO");
                const { isian, setuju, tolak, tahan, tahanDiputus, diputus } = isiApprove(form, BATAS_TOLAK, await bacaPutusanKini());
                hasil.tahan!.push(...tahan, ...(kering ? tahanDiputus : []));
                if (tahan.length) catat.catatan = `${tahan.length} SO ditahan menunggu jawaban sales (barang kurang/kosong)`;
                if (!setuju.length && !tolak.length) return;
                catat.dokumen = setuju.map((k) => k.so);
                catat.tolak = tolak.map((k) => `${k.so} (${rp(k.nilai)})`);
                await simpan(form, isian, async () => (await bacaForm(APPROVE, "approveSO")).form,
                    (baru) => [...setuju, ...tolak].filter((k) => adaIsian(baru, `sales_orders[${k.id}]`)).map((k) => k.so));
                if (!kering) hasil.diputus!.push(...diputus);
            });
            if (!opsi.semua) return; // load plan hanya di jam putaran penuh (kebiasaan admin 4–5 LP/hari)
            await langkah("loadplan", "Buat load plan", async (catat) => {
                const { form } = await bacaForm("/warehouseOutbound/outLoadplan", "outLoadplan", REFRESH_LOADPLAN());
                const { isian, so, id, to } = isiLoadPlan(form);
                if (to) catat.catatan = `${to} transfer order tidak disentuh robot (belum pernah dikerjakan; tangani manual)`;
                if (!id.length) return;
                catat.dokumen = so;
                await simpan(form, isian, async () => (await bacaForm("/warehouseOutbound/outLoadplan", "outLoadplan", REFRESH_LOADPLAN())).form,
                    (baru) => id.flatMap((satu, ke) => adaIsian(baru, `salesOrderDeliveryMethods[${satu}]`) ? [so[ke]] : []));
            });
        });
        if (!hasil.macet) await bagian(async () => {
            for (const satu of GUDANG) {
                await langkah(satu.kode, satu.judul, async (catat) => {
                    const lewati: string[] = [];
                    for (let ke = 0; ke < MAKS_PER_LANGKAH; ke += 1) {
                        if (ke) await masihBoleh(); // saklar dimatikan = berhenti di antara dokumen, bukan sesudah 20
                        const { form } = await bacaForm(satu.jalur, satu.tujuan);
                        const dok = dokumenGudang(form, satu.centang);
                        const lain = dok.filter((d) => !d.heinz).map((d) => d.label);
                        if (lain.length) catat.catatan = `Tidak disentuh (bukan prinsipal Heinz): ${[...new Set(lain)].join(", ")}`;
                        const tunggu = dok.filter((d) => d.heinz && !lewati.includes(d.nilai));
                        if (!tunggu.length) return;
                        const isianUntuk = (target: { nilai: string }) => isianForm(form, { tombol: satu.tombol,
                            centang: (nama, nilai) => satu.centang.test(nama) ? nilai === target.nilai : undefined, pilih: (nama) => satu.pilih?.[nama] });
                        if (kering) { tunggu.forEach(isianUntuk); catat.dokumen = tunggu.map((d) => d.label); return; } // layar tidak berubah: sekali daftar
                        const target = tunggu[0];
                        await simpan(form, isianUntuk(target), async () => (await bacaForm(satu.jalur, satu.tujuan)).form,
                            (baru) => dokumenGudang(baru, satu.centang).some((d) => d.nilai === target.nilai) ? [target.label] : []);
                        catat.dokumen.push(target.label);
                        lewati.push(target.nilai);
                    }
                    catat.catatan = `Berhenti di ${MAKS_PER_LANGKAH} dokumen per putaran; sisanya putaran berikutnya`;
                });
            }
        });
    });
    if (berhenti.length) hasil.berhenti = [...new Set(berhenti)].join(" | ");
    return hasil;
}

// ---------- Jadwal, pengaturan, catatan ----------

/** Dibaca saat dipakai (bukan saat modul dimuat): tes menjalankan putaran di folder sementara. */
const dir = () => path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "dome-robot");
/** Jam putaran penuh (1–8) WITA, meniru jam admin (pick list 28–30 Nov: ±10.15–10.40, 13.15–14.40, 17.50, 20.15–20.30). */
export const JAM_BAWAAN = ["10:30", "13:30", "17:00", "20:00"];
type Atur = { aktif: boolean; jam: string[]; oleh: string; diperbarui: string; slotSelesai?: string; macet?: { waktu: string; pesan: string } };

const bacaJson = async <T>(nama: string): Promise<T | null> => JSON.parse(await readFile(path.join(dir(), nama), "utf8").catch(() => "null"));
async function tulisJson(nama: string, isi: unknown, mode?: number) {
    await mkdir(dir(), { recursive: true });
    const sementara = path.join(dir(), `${nama}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`); // unik: dua penulis tidak saling rebut
    await writeFile(sementara, JSON.stringify(isi), mode ? { mode } : undefined);
    await rename(sementara, path.join(dir(), nama));
}
const bacaAtur = async (): Promise<Atur> => (await bacaJson<Atur>("proses.json")) ?? { aktif: false, jam: JAM_BAWAAN, oleh: "", diperbarui: "" };
const witaKini = (kini: Date) => new Date(kini.getTime() + 8 * 3_600_000).toISOString();

/** Slot jam terakhir yang sudah lewat hari ini (WITA) dan belum tuntas, "YYYY-MM-DD HH:MM"; null = tidak ada yang jatuh tempo. */
export function slotJatuhTempo(jam: string[], kini: Date, selesai?: string) {
    const wita = witaKini(kini);
    const lewat = jam.filter((satu) => satu <= wita.slice(11, 16)).sort().at(-1);
    const slot = lewat ? `${wita.slice(0, 10)} ${lewat}` : null;
    return slot && slot !== selesai ? slot : null;
}

/** Untuk layar: kapan putaran penuh berikutnya ("segera", "13:30", "besok 10:30"). */
export function putaranBerikut(atur: Pick<Atur, "jam" | "slotSelesai">, kini: Date) {
    if (slotJatuhTempo(atur.jam, kini, atur.slotSelesai)) return "segera (putaran 10 menit berikutnya)";
    const sekarang = witaKini(kini).slice(11, 16);
    const nanti = [...atur.jam].sort().find((satu) => satu > sekarang);
    return nanti ?? `besok ${[...atur.jam].sort()[0]}`;
}

export async function bacaProses() {
    const riwayat = (await readFile(path.join(dir(), "proses-riwayat.jsonl"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean)
        .slice(-30).reverse().flatMap((baris) => { try { return [JSON.parse(baris) as HasilProses]; } catch { return []; } });
    const atur = await bacaAtur();
    const tahanan = await bacaJson<{ waktu: string; daftar: Tahanan[] }>("tertahan.json");
    return { atur, berikut: atur.aktif && !atur.macet ? putaranBerikut(atur, new Date()) : null,
        terakhir: await bacaJson<HasilProses>("proses-terakhir.json"), riwayat,
        tahanan: tahanan ?? { waktu: "", daftar: [] }, putusan: await bacaPutusan(), salesHp: (await bacaJson<Record<string, string>>("sales-hp.json")) ?? {} };
}

// ---------- SO ditahan, keputusan admin, No HP sales (owner 3 Des 2026) ----------

/** Daftar SO ditahan terakhir; `sejak` = pertama kali terlihat ditahan (dipertahankan antarputaran). */
async function simpanTahanan(baru: Tahanan[]) {
    const lama = new Map(((await bacaJson<{ daftar: Tahanan[] }>("tertahan.json"))?.daftar ?? []).map((t) => [kunciTahan(t.jenis, t.soId), t.sejak]));
    const kini = new Date().toISOString();
    await tulisJson("tertahan.json", { waktu: kini, daftar: baru.map((t) => ({ ...t, sejak: lama.get(kunciTahan(t.jenis, t.soId)) ?? kini })) });
}

/** Keputusan yang SO-nya tidak pernah tampil lagi dibuang sesudah 2 hari (dicatat dikerjakan:false). */
const KEPUTUSAN_KEDALUWARSA = 48 * 3_600_000;
const berkasPutusan = (k: Pick<Keputusan, "jenis" | "soId">) => path.join(dir(), "keputusan", `${k.jenis}-${k.soId}.json`);

/** Hapus berkas keputusan HANYA bila isinya masih keputusan `k` itu (waktu + aksi sama); diputus ulang sementara = dibiarkan. */
async function hapusPutusanBila(k: Keputusan) {
    const kini = await readFile(berkasPutusan(k), "utf8").then((isi) => JSON.parse(isi) as Keputusan).catch(() => null);
    if (!kini || kini.waktu !== k.waktu || kini.aksi !== k.aksi) return false;
    await rm(berkasPutusan(k), { force: true });
    return true;
}

/** Keputusan yang menunggu dikerjakan robot: satu berkas per SO (data/dome-robot/keputusan/<jenis>-<soId>.json), tanpa saling timpa. */
async function bacaPutusan(): Promise<Keputusan[]> {
    const folder = path.join(dir(), "keputusan");
    const nama = (await readdir(folder).catch(() => [] as string[])).filter((satu) => /^(kredit|stok)-\d+\.json$/.test(satu)).sort();
    return (await Promise.all(nama.map(async (satu) => {
        try { return JSON.parse(await readFile(path.join(folder, satu), "utf8")) as Keputusan; } catch { return null; }
    }))).filter((k): k is Keputusan => Boolean(k));
}

/**
 * Admin menekan Lanjutkan / Batalkan (atau Urungkan keputusan yang belum dikerjakan) untuk SO di daftar ditahan. Hanya SO yang ADA di
 * daftar ditahan terakhir yang bisa diputus — robot mengerjakannya di putaran berikutnya (cron 10 menit saat aktif, atau Jalankan sekarang).
 */
export async function putuskanTahanan(minta: { soId: string; jenis: string; aksi: string }, oleh: string) {
    if (!/^\d+$/.test(minta.soId) || (minta.jenis !== "kredit" && minta.jenis !== "stok")) throw new GalatDome("SO atau jenis tahanan tidak sah", 400);
    const berkas = berkasPutusan({ jenis: minta.jenis, soId: minta.soId });
    if (minta.aksi === "urung") { await rm(berkas, { force: true }); return; }
    if (minta.aksi !== "lanjut" && minta.aksi !== "batal") throw new GalatDome("Pilih Lanjutkan atau Batalkan", 400);
    const t = ((await bacaJson<{ daftar: Tahanan[] }>("tertahan.json"))?.daftar ?? []).find((satu) => satu.soId === minta.soId && satu.jenis === minta.jenis);
    if (!t) throw new GalatDome("SO ini tidak ada lagi di daftar ditahan (sudah diproses atau dibaca ulang). Muat ulang halaman.", 409);
    await mkdir(path.dirname(berkas), { recursive: true });
    const sementara = `${berkas}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(sementara, JSON.stringify({ soId: t.soId, so: t.so, jenis: t.jenis, aksi: minta.aksi, oleh, waktu: new Date().toISOString(),
        toko: t.toko, sales: t.sales, nilai: t.nilai } satisfies Keputusan));
    await rename(sementara, berkas);
}

/** No HP sales Heinz menurut nama sales di Dome (diisi admin di layar Robot Heinz). Kosong = hapus. */
export async function simpanHpSales(sales: string, hp: string, normal: (hp: string) => string | null) {
    const nama = sales.trim();
    if (!nama || nama.length > 80) throw new GalatDome("Nama sales tidak sah", 400);
    const peta = (await bacaJson<Record<string, string>>("sales-hp.json")) ?? {};
    if (!hp.trim()) delete peta[nama];
    else {
        const sah = normal(hp);
        if (!sah) throw new GalatDome("No HP ditulis 08… (10–14 angka)", 400);
        peta[nama] = sah;
    }
    await tulisJson("sales-hp.json", peta, 0o600); // data pribadi: hanya pemilik berkas
}

/**
 * Pesan WA satu sales: capture SO yang ditahan (kredit: batas/piutang/terlambat; stok: barang kurang), lalu minta jawaban per SO.
 * `namaBarang` = SKU principal -> nama barang (Heinz.xlsx + master barang); tanpa nama = SKU saja.
 */
export function pesanWaSales(sales: string, daftar: Tahanan[], namaBarang: ReadonlyMap<string, string> = new Map()) {
    const baris = daftar.map((t, ke) => {
        const kepala = `${ke + 1}. ${t.so} · ${t.toko} · ${rp(t.nilai)}`;
        if (t.jenis === "kredit") return `${kepala}\n   MASALAH KREDIT: ${t.rincian.join(", ")}`;
        const kurang = (t.kurang ?? []).map((k) => `   - ${namaBarang.get(k.sku) ?? `SKU ${k.sku}`}: pesan ${k.pesan}, ${k.dapat ? `hanya ada ${k.dapat}` : "STOK KOSONG"}`);
        return [`${kepala}\n   BARANG KURANG/KOSONG:`, ...kurang, ...t.rincian.map((r) => `   ${r}`)].join("\n");
    });
    return [`Halo ${sales}, order Heinz berikut DITAHAN dulu:`, ...baris,
        "Mohon balas per nomor SO: LANJUT atau BATAL. Terima kasih."].join("\n");
}

/**
 * Saklar, jam putaran, dan Lanjutkan (sesudah macet) dari layar. Jam "HH:MM" 07:00–21:59 (jendela cron), 1–12, unik. Menyalakan
 * atau mengubah jam TIDAK memicu putaran penuh untuk jam yang sudah lewat hari ini (slot itu ditandai tuntas); yang ingin segera
 * memakai "Jalankan sekarang".
 */
export async function aturProses(ubah: { aktif?: boolean; jam?: string[]; lanjut?: boolean }, oleh: string) {
    const lama = await bacaAtur();
    const jam = ubah.jam ? [...new Set(ubah.jam.map((satu) => satu.trim()))].sort() : lama.jam;
    if (!jam.length || jam.length > 12 || jam.some((satu) => !/^(0[7-9]|1\d|2[01]):[0-5]\d$/.test(satu))) {
        throw new GalatDome("Jam putaran ditulis HH:MM antara 07:00 dan 21:59, dipisah koma (paling banyak 12)", 400);
    }
    const aktif = ubah.aktif ?? lama.aktif;
    const baru: Atur = { ...lama, aktif, jam, oleh, diperbarui: new Date().toISOString() };
    // Lanjutkan sesudah macet juga tidak langsung memicu putaran penuh: manusia baru saja membereskan layar Dome.
    if (aktif && (!lama.aktif || ubah.jam || ubah.lanjut)) baru.slotSelesai = slotJatuhTempo(jam, new Date()) ?? lama.slotSelesai;
    if (ubah.lanjut) delete baru.macet;
    await tulisJson("proses.json", baru);
    if (ubah.lanjut) await pasangPenanda(null); // manusia sudah memeriksa; penanda lama tidak memacetkan lagi
}

/** Catatan tulis-dulu satu simpanan yang sedang dikirim (lihat prosesDome `penanda`). */
const PENANDA = "proses-kirim.json";
type Penanda = { waktu: string; langkah: string };
const pasangPenanda = async (langkah: string | null) => langkah
    ? tulisJson(PENANDA, { waktu: new Date().toISOString(), langkah } satisfies Penanda)
    : rm(path.join(dir(), PENANDA), { force: true });

/**
 * Boleh lanjut ke langkah/dokumen berikutnya? Dibaca DI DALAM antrean sesi Dome (prosesDome), jadi putaran lain tidak sedang di tengah
 * simpanan: penanda yang masih ada = putaran terdahulu terputus sesudah mengirim (server mati/deploy) -> dicatat macet.
 */
async function bolehLanjut(paksa: boolean) {
    const kini = await bacaAtur();
    const tertinggal = await bacaJson<Penanda>(PENANDA);
    if (tertinggal) {
        kini.macet = { waktu: tertinggal.waktu, pesan: `${tertinggal.langkah}: simpanan sudah dikirim tetapi putarannya terputus sebelum terbukti (server berhenti di tengah).` };
        await tulisJson("proses.json", kini);
        await pasangPenanda(null);
        return false;
    }
    return !kini.macet && (paksa || kini.aktif);
}

/**
 * Satu putaran dari cron (`paksa` kosong) atau layar (`paksa` = jalankan 1–8 sekarang walau mati / di luar jam). Cron: mati atau
 * macet = tidak apa-apa; aktif = gudang 5–8 tiap putaran, 1–4 bila slot jam jatuh tempo. Slot ditandai tuntas bila keempat langkah
 * 1–4 berjalan tanpa galat (galat baca = dicoba lagi 10 menit kemudian; aman karena layar Dome dibaca ulang dari awal). Macet =
 * dicatat di proses.json dan robot diam sampai Lanjutkan; `kering` tetap boleh (tidak menulis). Pemeriksaan di sini hanya jalan
 * pintas: penentunya `bolehLanjut` di dalam antrean sesi (putaran yang menunggu giliran ikut berhenti bila yang di depannya macet).
 */
export async function putaranProsesDome(opsi: { paksa?: boolean; kering?: boolean } & OpsiDome = {}): Promise<HasilProses | null> {
    const atur = await bacaAtur();
    if (atur.macet && !opsi.kering) {
        if (!opsi.paksa) return null;
        throw new GalatDome(`Robot Dome berhenti sejak ${atur.macet.waktu}: ${atur.macet.pesan} Periksa layar itu di Dome, lalu tekan Lanjutkan.`, 409);
    }
    if (!opsi.paksa && !opsi.kering && !atur.aktif) return null;
    const slot = opsi.paksa || opsi.kering ? null : slotJatuhTempo(atur.jam, new Date(), atur.slotSelesai);
    const dipakai = new Map<string, Keputusan>(); // keputusan terakhir yang dibaca robot per SO (untuk menghapus yang tepat itu saja)
    const putusan = async () => {
        const kini = new Map((await bacaPutusan()).map((k) => [kunciTahan(k.jenis, k.soId), k]));
        for (const [kunci, k] of kini) dipakai.set(kunci, k);
        return kini;
    };
    const hasil = await prosesDome({ ...opsi, semua: Boolean(opsi.paksa || opsi.kering || slot), slot, putusan,
        ...(opsi.kering ? {} : { boleh: () => bolehLanjut(Boolean(opsi.paksa)), penanda: pasangPenanda }) });
    // Daftar SO ditahan hanya diganti bila kedua layarnya (Cek kredit, Approve) terbaca utuh pada putaran ini.
    const terbaca = ["kredit", "approve"].every((kode) => hasil.langkah.some((satu) => satu.kode === kode && !satu.galat));
    if (terbaca) await simpanTahanan(hasil.tahan ?? []);
    if (!hasil.kering) {
        const kini = await bacaAtur();
        if (hasil.macet) kini.macet = { waktu: hasil.waktu, pesan: hasil.macet };
        else if (slot && [...AWAL].every((kode) => hasil.langkah.some((satu) => satu.kode === kode && !satu.galat))) kini.slotSelesai = slot;
        if (hasil.macet || slot) await tulisJson("proses.json", kini);
        if (hasil.macet) await pasangPenanda(null);
        // Keputusan selesai HANYA bila dikerjakan dan terbukti di layar (`diputus`), dan berkasnya masih keputusan yang sama yang dipakai
        // (admin bisa memutus ulang selama putaran berjalan). Yang SO-nya tidak tampil lagi TIDAK dihapus di sini — layar yang "kosong"
        // karena tata letak berubah tidak boleh membuang jawaban admin; keputusan basi kedaluwarsa sesudah KEPUTUSAN_KEDALUWARSA.
        const selesai: (Keputusan & { selesai: string; dikerjakan: boolean })[] = [];
        for (const kunci of hasil.diputus ?? []) {
            const k = dipakai.get(kunci);
            if (k && await hapusPutusanBila(k)) selesai.push({ ...k, selesai: hasil.waktu, dikerjakan: true });
        }
        for (const k of await bacaPutusan()) {
            if (Date.parse(hasil.waktu) - Date.parse(k.waktu) > KEPUTUSAN_KEDALUWARSA && await hapusPutusanBila(k)) selesai.push({ ...k, selesai: hasil.waktu, dikerjakan: false });
        }
        if (selesai.length) await appendFile(path.join(dir(), "keputusan-riwayat.jsonl"), selesai.map((k) => `${JSON.stringify(k)}\n`).join(""));
    }
    // Putaran gudang tanpa pekerjaan tidak dicatat (±80 putaran/hari); yang bekerja, gagal, terjadwal, atau dari layar dicatat.
    if (hasil.semua || hasil.berhenti || hasil.langkah.some((satu) => satu.dokumen.length)) {
        await tulisJson("proses-terakhir.json", hasil);
        await appendFile(path.join(dir(), "proses-riwayat.jsonl"), `${JSON.stringify(hasil)}\n`);
    }
    return hasil;
}
