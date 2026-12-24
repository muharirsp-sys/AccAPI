/*
 * Tujuan: Pemilih barang satu baris order (O2): cari kode/nama HANYA di barang cabang pelanggan (jeda 300 ms, minimal 2 huruf, permintaan
 *   lama dibatalkan), hasil menampilkan satuan + harga per cabang pelanggan, barang tanpa daftar harga tidak bisa dipilih (Order Sales: juga
 *   barang yang SEMUA satuannya tanpa harga sah — petugas Order Baru boleh, memakai harga petugas), dan "cabang tanpa barang" (flag server)
 *   dijelaskan, bukan daftar kosong polos. Barang terpilih tampil sebagai kartu (Ganti barang). Stok gudang GD01 hasil sinkron Accurate
 *   tampil di hasil sebagai info (tidak membatasi jumlah); kartu barang terpilih membaca stok GD01 TERKINI dari Accurate (12 Nov 2026:
 *   angka sync 4x sehari tertinggal), gagal = angka sync dengan keterangan "per sinkron". Sisa sesudah order berjalan (owner Q1065)
 *   disebut lebih dulu; keputusan bila kurang ada di ./KurangStok.
 * Caller: app/(dashboard)/sales/OrderSales.tsx, app/(dashboard)/orders/OrderBaru.tsx.
 * Dependensi: ./useCari, ./order-cabang(-api), lib/promo-ui (rupiah), lib/tampil (waktuWita), components/fiori/{core,interactive}.
 * Main Functions: PemilihBarang.
 * Side Effects: HTTP GET /api/items/search, /api/items/stok (satu per barang terpilih).
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { Button, EmptyState, ListItem, MessageStrip, Skeleton, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/promo-ui";
import { waktuWita } from "@/lib/tampil";
import { MIN_HURUF, labelSatuan, type BarangPilih, type Galat, type PelangganPilih, type Peran } from "./order-cabang";
import { bacaStokLive, cariBarang } from "./order-cabang-api";
import { useCari, useLapisanCari } from "./useCari";

const BATAS_HASIL = 20;

export type BacaanBarang = { jenis: "memuat"; kode: string } | { jenis: "galat"; kode: string; galat: Galat };

type Props = {
    nomor: number;
    pelanggan: PelangganPilih | null;
    tanggal: string;
    nilai: BarangPilih | null;
    /** Barang dari kode (pemulihan draf) sedang dibaca / gagal dibaca. */
    bacaan?: BacaanBarang | null;
    peran: Peran;
    onPilih: (b: BarangPilih) => void;
    onLepas: () => void;
    onBacaUlang?: () => void;
    /** Alasan pemilih terkunci. */
    kunci?: string;
    label?: string;
    /** Sisa yang bisa dipesan menurut formulir; bawaan = angka hasil pencarian. */
    bisa?: string | null;
};

type StokLive = { jenis: "memuat" } | { jenis: "siap"; stok: string; gudangStok: string; per: string } | { jenis: "galat" };

/** Stok GD01 terkini barang terpilih, sekali per kode barang; ganti barang / lepas kartu = permintaan lama dibatalkan. */
function useStokLive(no: string | null, peran: Peran): StokLive | null {
    const [s, setS] = useState<{ no: string; v: StokLive } | null>(null);
    useEffect(() => {
        if (!no) return;
        const c = new AbortController();
        void bacaStokLive(no, c.signal, peran).then((h) => {
            if (h.ok) setS({ no, v: { jenis: "siap", ...h.data } });
            else if (!("batal" in h)) setS({ no, v: { jenis: "galat" } });
        });
        return () => c.abort();
    }, [no, peran]);
    return !no ? null : s?.no === no ? s.v : { jenis: "memuat" };
}

/** Angka Accurate terkini bila terbaca; selama memeriksa / bila gagal = angka sync pencarian, dengan keterangan mana yang tampil. */
function BarisStok({ b, live }: { b: BarangPilih; live: StokLive | null }) {
    if (live?.jenis === "siap") {
        return <div className="fi-small">Stok {live.gudangStok || b.gudangStok}: <b>{live.stok}</b> <span className="fi-muted">· Accurate {waktuWita(live.per)} WITA</span></div>;
    }
    if (!b.stok) return live?.jenis === "memuat" ? <div className="fi-small fi-muted">Stok {b.gudangStok ?? "gudang"}: memeriksa Accurate…</div> : null;
    return (
        <div className="fi-small">Stok {b.gudangStok}: <b>{b.stok}</b>{" "}
            <span className="fi-muted">· {live?.jenis === "memuat" ? "memeriksa Accurate…" : "per sinkron; stok terkini gagal dibaca"}</span>
        </div>
    );
}

export function PemilihBarang({ nomor, pelanggan, tanggal, nilai, bacaan, peran, onPilih, onLepas, onBacaUlang, kunci, label, bisa }: Props) {
    const [q, setQ] = useState("");
    // "Ganti barang" membuka pencarian TANPA melepas barang lama (seperti Ganti pelanggan): batal/Kembali = barang, satuan, dan jumlah utuh.
    const [mengganti, setMengganti] = useState(false);
    const { buka: lapisan, setBuka: setLapisan, tutup: tutupLapisan, ref: refLapisan } = useLapisanCari();
    const batalCari = () => { setQ(""); setMengganti(false); tutupLapisan(); };
    const cari = useCallback(async (kata: string, signal: AbortSignal) => (pelanggan
        ? cariBarang({ q: kata, pelanggan, tanggal, limit: BATAS_HASIL }, signal, peran)
        : { ok: false as const, batal: true as const }), [pelanggan, tanggal, peran]);
    const [hasil, cobaLagi] = useCari(q, (nilai === null || mengganti) && !bacaan && pelanggan !== null, `${pelanggan?.id ?? ""}|${tanggal}`, cari);
    const live = useStokLive(nilai?.no ?? null, peran);

    if (bacaan?.jenis === "memuat") return <Skeleton rows={1} label={`Membaca barang ${bacaan.kode}`} />;
    if (bacaan?.jenis === "galat") {
        return (
            <MessageStrip tone="neg" title={`${bacaan.galat.judul}.`}>
                {bacaan.galat.pesan} {bacaan.galat.tindakan}{" "}
                {bacaan.galat.tidakPasti && onBacaUlang && <Button variant="tertiary" onClick={onBacaUlang}>Coba lagi</Button>}
                <Button variant="tertiary" onClick={onLepas}>Cari barang lain</Button>
            </MessageStrip>
        );
    }
    if (nilai && !mengganti) {
        return (
            <div className="fi-panel" role="group" aria-label={`Barang ${nomor} terpilih`} style={{ padding: "var(--sp-3)" }}>
                <div className="fi-btnrow" style={{ justifyContent: "space-between", flexWrap: "nowrap" }}>
                    <div style={{ minWidth: 0 }}>
                        <b style={{ overflowWrap: "anywhere" }}>{nilai.name || nilai.no}</b>
                        <div className="fi-small fi-muted"><span className="fi-mono">{nilai.no}</span>{nilai.branchName ? ` · ${nilai.branchName}` : ""}</div>
                        {(bisa ?? nilai.bisa) && <div className="fi-small">Bisa dipesan: <b>{bisa ?? nilai.bisa}</b></div>}
                        <BarisStok b={nilai} live={live} />
                    </div>
                    <Button variant="tertiary" disabled={Boolean(kunci)} disabledReason={kunci} aria-label={`Ganti barang ${nomor}`} onClick={() => { setMengganti(true); setLapisan(true); }}>Ganti barang</Button>
                </div>
            </div>
        );
    }

    const items = hasil.jenis === "siap" ? hasil.data.items : [];
    const cabang = pelanggan?.branchName ?? "";
    return (
        <div className="fi-cari" data-buka={lapisan || undefined} ref={refLapisan}>
            {lapisan && <div className="fi-cari-kepala"><Button variant="tertiary" icon={<ArrowLeft className="fi-icon" aria-hidden />} onClick={batalCari}>Kembali</Button></div>}
            <FormField label={label ?? `Cari barang ${nomor}`} help={!pelanggan ? "Pilih pelanggan dulu; barang mengikuti cabang pelanggan."
                : kunci ? `Pencarian terkunci: ${kunci}.`
                    : `Ketik minimal ${MIN_HURUF} huruf kode atau nama barang.`}>
                {(a) => (
                    // autoFocus hanya sesudah "Ganti barang" (lapisan sudah terbuka saat kolom ini muncul), bukan untuk baris baru.
                    <input {...a} type="search" className="fi-input" autoComplete="off" value={q} placeholder="mis. BARANG A atau A-1"
                        disabled={!pelanggan || Boolean(kunci)} title={!pelanggan ? "Pilih pelanggan dulu" : kunci}
                        autoFocus={lapisan} onFocus={() => setLapisan(true)} onChange={(e) => setQ(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Escape" && lapisan) batalCari(); }} />
                )}
            </FormField>
            {mengganti && nilai && (
                <div><Button variant="tertiary" onClick={batalCari}>Batal ganti, tetap {nilai.name || nilai.no}</Button></div>
            )}
            <div className="fi-cari-hasil" aria-live="polite" style={{ minWidth: 0 }}>
                {hasil.jenis === "memuat" && <StatusBadge tone="info" busy>Mencari barang…</StatusBadge>}
                {hasil.jenis === "galat" && (
                    <MessageStrip tone="neg" title={`${hasil.galat.judul}.`}>
                        {hasil.galat.pesan} {hasil.galat.tindakan}{" "}
                        <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={cobaLagi}>Coba lagi</Button>
                    </MessageStrip>
                )}
                {hasil.jenis === "siap" && items.length === 0 && (hasil.data.cabangKosong
                    ? <EmptyState title={`Cabang ${cabang} belum punya barang yang bisa diorder`}
                        message="Master barang cabang ini belum tersinkron, atau semua barangnya nonaktif. Hubungi Admin untuk menyinkronkan master barang." />
                    : <EmptyState title={`Tidak ada barang “${q.trim()}” di cabang ${cabang}`}
                        message="Pencarian hanya menampilkan barang cabang pelanggan; barang nonaktif tidak ikut. Coba kode atau kata lain." />)}
                {hasil.jenis === "siap" && items.length > 0 && (
                    <ul className="fi-list" style={{ display: "block", border: "1px solid var(--line)", borderRadius: "var(--r-sm)", overflow: "hidden", margin: 0 }} aria-label="Hasil pencarian barang">
                        {items.map((b) => {
                            const tanpaDaftar = b.units.length === 0;
                            // Harga master TIDAK sah (standar / 0 / cabang lain) = price null: sales tidak bisa memesannya; petugas boleh dengan harga petugas.
                            const tanpaHargaSah = peran === "sales" && !tanpaDaftar && b.units.every((u) => u.price === null);
                            const ringkas = tanpaDaftar ? "belum ada daftar harga" : b.units.map((u) => labelSatuan(u, true, rupiah).replace(" · ", " ")).join(" · ");
                            const tutup = tanpaDaftar || tanpaHargaSah;
                            return (
                                <li key={b.id}>
                                    <ListItem nama={b.name} amount={b.bisa ? `Sisa ${b.bisa}` : b.stok ? `Stok ${b.stok}` : undefined} title={b.no} meta={`${b.branchName ?? ""} · ${ringkas}`}
                                        badge={tutup ? <StatusBadge tone="warn">Belum bisa dipilih</StatusBadge> : undefined}
                                        onClick={tutup ? undefined : () => {
                                            // Ganti = baris dikosongkan dulu (satuan + jumlah lama tidak terbawa ke barang baru), seperti sebelumnya.
                                            if (mengganti) onLepas();
                                            batalCari();
                                            onPilih(b);
                                        }} />
                                </li>
                            );
                        })}
                    </ul>
                )}
                {hasil.jenis === "siap" && items.some((b) => b.bisa) && <p className="fi-small fi-muted">Sisa = stok gudang dikurangi order yang belum difakturkan.</p>}
                {hasil.jenis === "siap" && items.some((b) => b.stok && !b.bisa) && (
                    <p className="fi-small fi-muted">Stok gudang {items.find((b) => b.gudangStok)?.gudangStok}{hasil.data.stokPer ? ` per sinkron Accurate ${waktuWita(hasil.data.stokPer)} WITA` : ""}. Hanya info; bisa berubah sebelum faktur dikirim.</p>
                )}
                {hasil.jenis === "siap" && items.length >= BATAS_HASIL && <p className="fi-small fi-muted">Menampilkan {BATAS_HASIL} teratas. Persempit pencarian dengan kode atau nama yang lebih lengkap.</p>}

            </div>
        </div>
    );
}
