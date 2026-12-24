/*
 * Tujuan: Keputusan saat stok tidak cukup di formulir order (owner Q1064, Q1067): tiap baris yang kurang harus dipilih penyelesaiannya, barang tidak pernah diganti diam-diam,
 *   dan kekurangannya dicatat sesudah order tersimpan. Stok yang gagal dibaca tidak menahan order.
 * Caller: app/(dashboard)/sales/OrderSales.tsx, app/(dashboard)/orders/{OrderBaru,OrderDetail}.tsx. Dependensi: GET|POST /api/stok, lib/stok/aturan, ./PemilihBarang, components/fiori.
 * Main Functions: useStokOrder, BarisKurangStok, CatatanKurangStok, KurangTertunda, StokOrderTersimpan. Side Effects: HTTP; localStorage (catatan yang belum terkirim).
 */
"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { Nama } from "@/components/fiori/core";
import { PILIHAN, bagiBaris, jumlahKurang, labelPilihan, type BagianBaris, type Pilihan } from "@/lib/stok/aturan";
import type { StokBarang } from "@/lib/stok/db";
import type { BarangPilih, PelangganPilih, Peran } from "./order-cabang";
import { PemilihBarang } from "./PemilihBarang";

const URL_STOK = "/api/stok";
type Cek = { barang: Record<string, StokBarang>; peringatan: string | null };
async function bacaStok<T>(kueri: URLSearchParams | string, batasMs = 8_000): Promise<Load<T>> {
    try {
        const r = await fetch(`${URL_STOK}?${kueri}`, { cache: "no-store", signal: AbortSignal.timeout(batasMs) }), j = await r.json().catch(() => null) as (T & { ok?: boolean; error?: string }) | null;
        return r.ok && j?.ok ? { status: "siap", data: j } : { status: "galat", error: j?.error ?? "Stok belum bisa dibaca." };
    } catch { return { status: "galat", error: "Stok belum bisa dibaca karena sinyal terputus. Coba lagi saat ada sinyal." }; }
}
const cekStok = (kode: readonly string[], untuk?: string) => bacaStok<Cek>(new URLSearchParams([["bagian", "cek"], ...(untuk ? [["untuk", untuk]] : []), ...kode.map((k) => ["kode", k])]));

type BarisIsian = { code: string; unit: string; quantity: string; barang: BarangPilih | null };
/** Kekurangan yang sudah diputuskan dan tidak (seluruhnya) ada lagi di order. Ikut draf ponsel; `barang` hanya selama layar terbuka. */
export type KurangDicatat = { /** Toko yang memintanya; ganti toko = tidak ikut. */ toko: string; code: string; nama: string; unit: string; quantity: string; muat: number; kurang: number; pilihan: Pilihan; ganti?: string; gantiNama?: string; barang?: BarangPilih };
type Kirim = { code: string; unit: string; quantity: string; kurang: number; pilihan: Pilihan; ganti?: string };
const kunciBaris = (b: BarisIsian) => [b.code, b.unit, b.quantity.trim()].join("|");

/** Satu isian formulir: mengirim ulang isian yang sama mengganti catatannya, tidak menambah. `pernah` = mungkin sudah tercatat di server. */
const isianBaru = () => ({ id: crypto.randomUUID() as string, pernah: false });

export type StokOrder = ReturnType<typeof useStokOrder>;
export function useStokOrder<T extends BarisIsian>({ lines, setLines, barisBaru, kosong, toko }: { /** Kode toko terpilih; "" = belum ada. */ toko: string; lines: T[]; setLines: Dispatch<SetStateAction<T[]>>; barisBaru: (b: BarangPilih, unit: string, quantity: string) => T; kosong: () => T }) {
    const kode = [...new Set(lines.filter((l) => l.barang).map((l) => l.code.trim()))].sort(), kunciKode = kode.join("|");
    const [cek, setCek] = useState<Cek | null>(null), [semua, setSemua] = useState<KurangDicatat[]>([]), dicatat = semua.filter((d) => !toko || !d.toko || d.toko === toko);
    /** Penyelesaian yang tidak mengubah jumlah order; ikut toko dan jumlahnya, jadi hilang sendiri bila salah satunya diubah. */
    const [tetap, setTetap] = useState<Record<string, Pilihan>>({}), kunciTetap = (l: BarisIsian) => [toko, kunciBaris(l)].join("|");
    const terisi = dicatat.length > 0 || lines.some((l) => l.code.trim()), [tadiTerisi, setTadiTerisi] = useState(terisi), [isian, setIsian] = useState(isianBaru);
    // Formulir yang dikosongkan = isian baru: order berikutnya tidak mengganti catatan order sebelumnya yang hasil kirimnya belum pasti.
    if (terisi !== tadiTerisi) { setTadiTerisi(terisi); if (!terisi) setIsian(isianBaru()); }
    useEffect(() => {
        if (!kunciKode) return;
        let hidup = true;
        const t = setTimeout(() => void cekStok(kunciKode.split("|")).then((h) => { if (hidup && h.data) setCek(h.data); }), 300);
        return () => { hidup = false; clearTimeout(t); };
    }, [kunciKode]);
    const bagi = (c: Cek | null) => bagiBaris(lines, c?.barang ?? {}), bagian = bagi(cek);
    const belum = (b: (BagianBaris | null)[]) => lines.findIndex((l, i) => (b[i]?.kurang ?? 0) > 0 && !tetap[kunciTetap(l)]), perlu = belum(bagian);

    function pilih(index: number, pilihan: Pilihan, pengganti?: BarangPilih) {
        const l = lines[index], b = bagian[index];
        if (!l?.barang || !b) return;
        if (PILIHAN[pilihan].utuh) { setTetap((s) => ({ ...s, [kunciTetap(l)]: pilihan })); return; }
        const barang = l.barang, unit = pengganti && (pengganti.units.some((u) => u.unit === l.unit) ? l.unit : pengganti.units.length === 1 ? pengganti.units[0].unit : "");
        setSemua((s) => [...s, { toko, code: l.code, nama: barang.name, unit: l.unit, quantity: l.quantity.trim(), muat: b.muat, kurang: jumlahKurang(pilihan, b), pilihan, barang, ...(pengganti ? { ganti: pengganti.no, gantiNama: pengganti.name } : {}) }]);
        setLines((s) => {
            const sisa = s.flatMap((x, i) => (i !== index ? [x] : b.muat > 0 ? [{ ...x, quantity: String(b.muat) }] : []));
            // Satuan sama = jumlah yang kurang; satuan lain dikosongkan supaya jumlahnya diisi orang.
            if (pengganti) sisa.push(barisBaru(pengganti, unit ?? "", unit === l.unit ? String(Number(l.quantity) - b.muat) : ""));
            return sisa.length ? sisa : [kosong()];
        });
    }
    const barisSama = (d: KurangDicatat) => lines.findIndex((l) => l.code === d.code && l.unit === d.unit);
    /** Tanpa barisnya dan tanpa data barangnya (draf yang belum selesai dibaca), mengurungkan akan menghilangkan permintaannya. */
    const bisaUrung = (d: KurangDicatat) => Boolean(d.barang) || barisSama(d) >= 0;
    /** Yang kurang ditambahkan kembali ke barisnya, supaya bisa dipilih ulang. Jumlah yang sudah diubah orang tetap dihitung. Barang pengganti dihapus orangnya sendiri. */
    function urungkan(d: KurangDicatat) {
        const baris = barisSama(d), n = Number(d.quantity) - d.muat;
        if (!bisaUrung(d)) return;
        setSemua((s) => s.filter((x) => x !== d));
        setLines((s) => (baris >= 0 ? s.map((l, i) => (i === baris ? { ...l, quantity: String((Number(l.quantity) || 0) + n) } : l)) : [...s.filter((l) => l.code), barisBaru(d.barang!, d.unit, String(n))]));
    }
    const kirimDicatat = (): Kirim[] => dicatat.map(({ code, unit, quantity, kurang, pilihan, ganti }) => ({ code, unit, quantity, kurang, pilihan, ...(ganti ? { ganti } : {}) }));
    /** Dibaca ulang tepat sebelum order dikirim (Q1067). Stok yang gagal dibaca memakai bacaan terakhir. */
    async function periksa(): Promise<Kirim[]> {
        const h = kunciKode ? await cekStok(kunciKode.split("|")) : null, c = h?.data ?? cek, b = bagi(c);
        if (h?.data) setCek(h.data);
        const i = belum(b);
        if (i >= 0) throw new Error(`Stok ${lines[i].barang?.name ?? lines[i].code} baru saja berubah: tinggal ${c?.barang[lines[i].code]?.teks ?? "tidak cukup"}. Tutup jendela ini, lalu pilih penyelesaiannya di baris barang itu.`);
        return [...kirimDicatat(),
            ...lines.flatMap((l, n) => { const x = b[n], p = tetap[kunciTetap(l)]; return x && x.kurang > 0 && p ? [{ code: l.code, unit: l.unit, quantity: l.quantity.trim(), kurang: x.kurang, pilihan: p }] : []; })];
    }
    /** `orderRef` kosong = tanpa order, atau hasil kirimnya belum pasti. Tidak ada lagi yang kurang tetap dikabarkan bila isian ini pernah dicatat, supaya catatan lamanya terhapus. */
    function catat(baris: Kirim[], orderRef: string, tanggal: string) {
        if (!baris.length && !isian.pernah) return;
        tulisTertunda([...bacaTertunda().filter((x) => x.kunci !== isian.id || x.customerNo !== toko), { kunci: isian.id, orderRef, customerNo: toko, tanggal, baris }]);
        window.dispatchEvent(new Event(KABAR));
        setIsian((s) => ({ ...s, pernah: true }));
    }
    const bersihkan = () => { setSemua([]); setTetap({}); setCek(null); setIsian(isianBaru()); };
    /** Dari draf ponsel. Kuncinya ikut: kekurangannya bisa sudah tercatat saat hasil kirimnya belum pasti. */
    const pulihkan = (d: KurangDicatat[], kunci: string) => { setSemua(d); if (kunci) setIsian({ id: kunci, pernah: true }); };
    const isiBarang = (b: BarangPilih) => setSemua((s) => s.map((d) => (d.code === b.no ? { ...d, barang: b } : d)));
    return { bagian, dicatat, semua, kunciIsian: isian.id, pulihkan, isiBarang, bisaUrung, peringatan: cek?.peringatan ?? null, pilih, urungkan, periksa, kirimDicatat, catat, bersihkan,
        teks: (code: string) => cek?.barang[code.trim()]?.teks ?? null, pilihanDi: (index: number): Pilihan | "" => (lines[index] ? tetap[kunciTetap(lines[index])] ?? "" : ""), dipesan: (code: string) => (cek?.barang[code.trim()]?.dipesan ?? 0) > 0,
        /** Alasan Kirim/Simpan terkunci; undefined = tidak ada baris yang menunggu keputusan. */
        kunci: perlu >= 0 ? `Stok barang ${perlu + 1} tidak cukup; pilih penyelesaiannya` : undefined };
}

/** Pilihan penyelesaian di bawah satu baris order. Tidak tampil bila stoknya cukup atau belum bisa dinilai. */
export function BarisKurangStok({ stok, index, line, pelanggan, tanggal, peran }: { stok: StokOrder; index: number; line: BarisIsian; pelanggan: PelangganPilih | null; tanggal: string; peran: Peran }) {
    const b = stok.bagian[index], pilihan = stok.pilihanDi(index), [mengganti, setMengganti] = useState("");
    if (!b || b.kurang <= 0) return null;
    const ganti = mengganti === kunciBaris(line);
    return (
        <div className="grid gap-2">
            <MessageStrip tone={pilihan ? "info" : "warn"} title={b.muat > 0 ? `Stok hanya cukup untuk ${b.muat} ${line.unit}.` : "Stok barang ini habis."}>{stok.dipesan(line.code) ? "Sebagian stoknya sudah dipesan di order lain." : null}</MessageStrip>
            <FormField label={`Kekurangan barang ${index + 1}`} required help={ganti ? "Tanyakan dulu ke toko, lalu cari barang penggantinya di bawah." : undefined}>
                {(a) => <select {...a} className="fi-input" value={ganti ? "ganti" : pilihan} onChange={(e) => { const p = e.target.value as Pilihan | ""; setMengganti(p === "ganti" ? kunciBaris(line) : ""); if (p && p !== "ganti") stok.pilih(index, p); }}>
                    <option value="" disabled>Pilih penyelesaian</option>
                    {(Object.keys(PILIHAN) as Pilihan[]).map((p) => <option key={p} value={p}>{labelPilihan(p, b.muat)}</option>)}
                </select>}
            </FormField>
            {pilihan === "gudang" && <GudangLain no={line.code} />}
            {ganti && <PemilihBarang nomor={index + 1} label={`Cari pengganti barang ${index + 1}`} pelanggan={pelanggan} tanggal={tanggal} nilai={null} peran={peran} onLepas={() => {}}
                onPilih={(p) => { if (p.no === line.code) return; setMengganti(""); stok.pilih(index, "ganti", p); }} />}
        </div>
    );
}
/** Owner Q169: Sales hanya tahu ada atau tidak; memindahkan barang tetap keputusan petugas gudang. */
function GudangLain({ no }: { no: string }) {
    const [load, ulang] = useLoad(useCallback(() => bacaStok<{ ada: boolean; gudang: { nama: string; teks: string }[] }>(new URLSearchParams({ bagian: "gudang", no }), 20_000), [no]));
    if (load.status === "galat") return <p className="fi-small" role="status">{load.error} <Button variant="tertiary" onClick={ulang}>Coba lagi</Button></p>;
    const d = load.data;
    return <p className="fi-small" role="status">{!d ? "Memeriksa gudang lain…" : !d.ada ? "Gudang lain juga kosong." : d.gudang.length ? `Ada di ${d.gudang.map((g) => `${g.nama} (${g.teks})`).join(", ")}. Pemindahannya diputuskan petugas gudang.` : "Ada stok di gudang lain. Pemindahannya diputuskan petugas gudang."}</p>;
}

/** Kekurangan yang sudah diputuskan pada order ini, masing-masing bisa diurungkan. `onSimpan` = dicatat tanpa order, bila tidak ada barang yang bisa dikirim. */
export function CatatanKurangStok({ stok, onSimpan }: { stok: StokOrder; onSimpan?: () => void }) {
    const lain = stok.semua.length - stok.dicatat.length, kaki = <>
        {lain > 0 && <p className="fi-small" role="status">{lain} kekurangan barang untuk toko sebelumnya tidak ikut dicatat. Periksa lagi jumlah barang di order ini.</p>}
        {stok.peringatan && <p className="fi-small fi-muted">{stok.peringatan}</p>}
    </>;
    if (!stok.dicatat.length) return kaki;
    return (
        <section aria-label="Kekurangan yang dicatat" className="grid gap-2">
            <h3 className="fi-label" style={{ margin: 0 }}>Tidak ikut di order ini</h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{stok.dicatat.map((d, i) => (
                <li key={i} className="flex items-center justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
                    <span className="min-w-0" style={{ overflowWrap: "anywhere" }}><Nama>{d.nama}</Nama><span className="fi-small fi-muted" style={{ display: "block" }}>{Number(d.quantity) - d.muat} {d.unit}, {PILIHAN[d.pilihan].singkat}{d.gantiNama ? <> <Nama>{d.gantiNama}</Nama></> : ""}</span></span>
                    <Button variant="tertiary" aria-label={`Urungkan ${d.nama}`} disabled={!stok.bisaUrung(d)} disabledReason="Data barangnya belum terbaca; tunggu sebentar atau muat ulang halaman" onClick={() => stok.urungkan(d)}>Urungkan</Button>
                </li>))}</ul>
            {onSimpan ? <div><Button onClick={onSimpan}>Catat tanpa order</Button></div> : <p className="fi-small fi-muted">Dicatat sesudah order tersimpan.</p>}
            {kaki}
        </section>
    );
}

// ---------------------------------------------------------------- pencatatan: disimpan di perangkat dulu, lalu dikirim
const TERTUNDA = "accapi.stok-kurang.v1", KABAR = "accapi:stok-kurang";
type Catatan = { kunci: string; orderRef: string; customerNo: string; tanggal: string; baris: Kirim[] };
/** Dipakai bila penyimpanan peramban diblokir. */
let ingatan: Catatan[] = [];
const bacaTertunda = (): Catatan[] => { try { const d = JSON.parse(localStorage.getItem(TERTUNDA) ?? "[]"); return Array.isArray(d) ? d : []; } catch { return ingatan; } };
const tulisTertunda = (d: Catatan[]) => { ingatan = d; try { if (d.length) localStorage.setItem(TERTUNDA, JSON.stringify(d)); else localStorage.removeItem(TERTUNDA); } catch { /* `ingatan` yang dipakai */ } };
/** `ditolak` = catatan yang ditolak server dengan pasti (mengulang tidak akan menolong); hanya itu yang boleh dibuang orang. */
type Gagal = { sebab: string; ditolak: string[] };
async function kirimTertunda(): Promise<Gagal> {
    const h: Gagal = { sebab: "", ditolak: [] };
    for (const c of bacaTertunda()) {
        const r = await fetch(URL_STOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aksi: "kurang_catat", ...c }), signal: AbortSignal.timeout(15_000) }).catch(() => null);
        // Dibandingkan isinya: isian yang sama bisa sudah diganti catatan yang lebih baru selama menunggu jawaban.
        if (r?.ok) { tulisTertunda(bacaTertunda().filter((x) => JSON.stringify(x) !== JSON.stringify(c))); continue; }
        h.sebab = !r ? "Sinyal terputus." : r.status === 401 ? "Sesi login berakhir. Masuk ulang, lalu coba lagi." : String((await r.json().catch(() => null) as { error?: string } | null)?.error ?? "Server belum menjawab dengan benar.");
        if (r && r.status >= 400 && r.status < 500 && ![401, 408, 429].includes(r.status)) h.ditolak.push(JSON.stringify(c));
    }
    return h;
}
/** Mengirim catatan kekurangan yang tersimpan di perangkat; tampil hanya bila ada yang gagal. ponytail: satu simpanan per perangkat, jadi akun yang sedang masuk yang tercatat. */
export function KurangTertunda() {
    const [{ sebab, ditolak }, setGagal] = useState<Gagal>({ sebab: "", ditolak: [] }), [jalan, setJalan] = useState(false), sibuk = useRef(false), lagi = useRef(false);
    const kirim = useCallback(async () => {
        if (sibuk.current) { lagi.current = true; return; } // catatan baru yang datang selagi mengirim ikut putaran berikutnya
        sibuk.current = true; setJalan(true);
        try { do { lagi.current = false; setGagal(await kirimTertunda()); } while (lagi.current); } finally { sibuk.current = false; setJalan(false); }
    }, []);
    useEffect(() => {
        const t = setTimeout(() => void kirim(), 0), dengar = () => void kirim();
        window.addEventListener(KABAR, dengar); window.addEventListener("online", dengar);
        return () => { clearTimeout(t); window.removeEventListener(KABAR, dengar); window.removeEventListener("online", dengar); };
    }, [kirim]);
    if (!sebab) return null;
    return <MessageStrip tone="warn" title="Kekurangan barang belum tercatat.">{sebab} Ordernya sendiri tidak terpengaruh. <Button variant="tertiary" disabled={jalan} disabledReason="Sedang dikirim" onClick={() => void kirim()}>Coba lagi</Button>{" "}
        {ditolak.length > 0 && <Button variant="tertiary" onClick={() => { tulisTertunda(bacaTertunda().filter((x) => !ditolak.includes(JSON.stringify(x)))); void kirim(); }}>Buang catatan</Button>}</MessageStrip>;
}

/** Order yang sudah tersimpan: cukupkah stoknya sesudah order yang lebih dulu? Diam bila cukup, sudah difakturkan, atau tidak terbaca. */
export function StokOrderTersimpan({ id, lines }: { id: string; lines: readonly { code: string; unit: string; quantity: string }[] }) {
    const isi = JSON.stringify(lines.filter((l) => l.code).map(({ code, unit, quantity }) => ({ code, unit, quantity: String(quantity) })));
    const [load] = useLoad(useCallback(() => cekStok([...new Set((JSON.parse(isi) as { code: string }[]).map((l) => l.code))], `web:${id}`), [id, isi]));
    if (!load.data) return null;
    const baris = JSON.parse(isi) as { code: string; unit: string; quantity: string }[], kurang = bagiBaris(baris, load.data.barang).flatMap((b, i) => (b && b.kurang > 0 ? [{ ...baris[i], ...b }] : []));
    if (!kurang.length) return null;
    return (
        <MessageStrip tone="warn" title="Stok tidak cukup untuk order ini.">Sudah dikurangi order yang masuk lebih dulu.
            <ul className="fi-titik">{kurang.map((k, i) => <li key={i}><Nama>{load.data!.barang[k.code]?.nama ?? k.code}</Nama>: diminta {k.quantity} {k.unit}, {k.muat > 0 ? `cukup untuk ${k.muat} ${k.unit}` : "stoknya habis"}</li>)}</ul>
        </MessageStrip>
    );
}
