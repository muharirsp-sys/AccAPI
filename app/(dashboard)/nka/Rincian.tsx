/*
 * Tujuan: Satu jaringan toko NKA (owner Q1154): yang perlu ditindaklanjuti, hubungan data yang menunggu diperiksa, urusan kantor pusat, pembelian dan penerimaan barang, outlet, dan peluang listing.
 * Caller: ./Nka. Dependensi: GET|POST /api/nka, ./Urusan, ./Titik, lib/nka/aturan, components/fiori. Main Functions: Rincian, Hubungan, Peluang. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Button, EmptyState, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { ALASAN_MIN, HARI, HUBUNGAN_MAKS, perluDitindak, type AksiHubungan } from "@/lib/nka/aturan";
import type { Peluang as BarisPeluang } from "@/lib/nka/db";
import { tanggalWita } from "@/lib/tampil";
import { BARIS, UL, URL_NKA, angka, type Buka, type Pilihan, type Rinci } from "./bersama";
import { Outlet, Pembelian } from "./Titik";
import { DaftarUrusan } from "./Urusan";

type Props = { r: Rinci; /** gagal memuat ulang; yang tampil hasil sebelumnya */ lama?: string; pilihan?: Pilihan; onBuka: (b: Buka) => void; onUbah: () => void; onSelesai: (teks: string) => void };
export function Rincian({ r, lama, pilihan, onBuka, onUbah, onSelesai }: Props) {
    const perlu = perluDitindak(r.akun), k = r.hak.kelola, petugas = r.hak.cek && !k && !r.hak.sahkan;
    const outlet = <Outlet key="outlet" r={r} pilihan={pilihan} onTambah={() => onBuka({ jenis: "titik" })} onCek={(titikId) => onBuka({ jenis: "cek", titikId })} onSelesai={onSelesai} />;
    return (
        <div className="grid gap-3">
            {lama && <MessageStrip tone="neg" title="Gagal memuat ulang.">{lama} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <Section title={r.akun.nama} subtitle={`Penanggung jawab ${r.akun.pjNama}`} actions={k && <Button onClick={onUbah}>Ubah</Button>}>
                <div className="fi-sect-in">
                    {perlu.length === 0 ? <p style={{ margin: 0 }}>Tidak ada yang perlu ditindaklanjuti.</p> : <ul aria-label="Perlu ditindaklanjuti" className="flex flex-wrap gap-2" style={UL}>{perlu.map((p) => <li key={p.teks}><StatusBadge tone={p.tone} wrap>{p.teks}</StatusBadge></li>)}</ul>}
                </div>
            </Section>
            {petugas && outlet /* pekerjaannya mengecek outlet, jadi itu yang pertama terlihat di ponsel */}
            <Hubungan r={r} onSelesai={onSelesai} />
            <DaftarUrusan r={r} pilihan={pilihan} onBuat={() => onBuka({ jenis: "urusan" })} onSelesai={onSelesai} />
            <Pembelian r={r} pilihan={pilihan} onTambah={() => onBuka({ jenis: "titik" })} onSelesai={onSelesai} />
            {!petugas && outlet}
            <Peluang r={r} onBuka={onBuka} />
        </div>
    );
}

/** Transaksi baru terbaca sesudah orang lain mencocokkan nama di sini dengan nama di Accurate. */
function Hubungan({ r, onSelesai }: { r: Rinci; onSelesai: (teks: string) => void }) {
    const [aksi, setAksi] = useState<{ aksi: AksiHubungan; ids: string[]; nama: string } | null>(null), [alasan, setAlasan] = useState("");
    const rows = r.titik.flatMap((t) => [t.kode, t.gudang].flatMap((h) => (h?.status === "menunggu" ? [{ h, t, kode: h === t.kode }] : []))), boleh = rows.filter((x) => r.hak.sahkan && !x.h.milikSaya).slice(0, HUBUNGAN_MAKS);
    if (rows.length === 0) return null;
    const jalan = async () => { await kirim(URL_NKA, { hubungan: { ids: aksi!.ids, aksi: aksi!.aksi, alasan: alasan.trim() } }); setAksi(null); onSelesai(aksi!.aksi === "sahkan" ? `${angka(aksi!.ids.length)} hubungan disahkan.` : `${aksi!.nama}: hubungan ${aksi!.aksi === "tolak" ? "ditolak" : "dilepas"}.`); };
    const mulai = (a: AksiHubungan, ids: string[], nama: string) => { setAlasan(""); setAksi({ aksi: a, ids, nama }); };
    return (
        <Section title="Hubungan menunggu diperiksa" subtitle={`${angka(rows.length)} hubungan`} actions={boleh.length > 1 && <Button onClick={() => mulai("sahkan", boleh.map((x) => x.h.id), `${boleh.length} hubungan`)}>Sahkan semua</Button>}>
            <div className="fi-sect-in">
                <p className="fi-small" style={{ margin: "0 0 6px" }}>Cocokkan namanya. Pembelian dan penerimaan barang baru tampil sesudah disahkan orang lain.</p>
                <ul aria-label="Hubungan menunggu diperiksa" style={UL}>{rows.map(({ h, t, kode }) => (
                    <li key={h.id} className="grid gap-2" style={BARIS}>
                        <span style={{ overflowWrap: "anywhere" }}><b>{t.nama}</b>{kode ? <>{" "}adalah kode <b>{h.label}</b> di Accurate</> : <>{" "}dipasok gudang <b>{h.label}</b></>}</span>
                        <span className="fi-small" style={{ overflowWrap: "anywhere" }}>{kode && `Di Accurate: ${h.ket || "nama tidak ditemukan"}. `}{t.alamat && `Alamat di sini: ${t.alamat}. `}Dihubungkan {h.dibuatNama}{h.gantiNama && `, namanya diganti ${h.gantiNama}`}.</span>
                        {h.milikSaya && r.hak.sahkan && <span className="fi-small fi-muted">Anda yang menghubungkannya atau mengganti namanya, jadi diperiksa orang lain.</span>}
                        <div className="fi-btnrow">
                            {r.hak.sahkan && !h.milikSaya && <><Button variant="primary" aria-label={`Sahkan ${t.nama}`} onClick={() => mulai("sahkan", [h.id], t.nama)}>Sahkan</Button><Button aria-label={`Tolak ${t.nama}`} onClick={() => mulai("tolak", [h.id], t.nama)}>Tolak</Button></>}
                            {r.hak.kelola && <Button variant="tertiary" aria-label={`Lepas ${t.nama}`} onClick={() => mulai("lepas", [h.id], t.nama)}>Lepas</Button>}
                        </div>
                    </li>))}</ul>
            </div>
            {aksi && <ConfirmDialog open onClose={() => setAksi(null)} title={`${{ sahkan: "Sahkan", tolak: "Tolak", lepas: "Lepas" }[aksi.aksi]} ${aksi.nama}`} confirmLabel={{ sahkan: "Sahkan", tolak: "Tolak hubungan", lepas: "Lepas hubungan" }[aksi.aksi]} tone={aksi.aksi === "sahkan" ? undefined : "negative"} onConfirm={jalan}
                confirmDisabled={aksi.aksi !== "sahkan" && alasan.trim().length < ALASAN_MIN ? `Tulis alasannya, minimal ${ALASAN_MIN} huruf` : undefined} factsAlign="start"
                facts={[["Akibat", aksi.aksi === "sahkan" ? "Pembelian dan penerimaan barangnya langsung tampil di jaringan ini" : "Harus dihubungkan ulang sebelum transaksinya tampil"]]}>
                {aksi.aksi !== "sahkan" && <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>}
            </ConfirmDialog>}
        </Section>
    );
}

/** Satu jaringan bisa punya ratusan peluang; semuanya dikirim supaya pilihan principal tidak menyembunyikan apa pun, tetapi tampil bertahap. */
const PER_TAMPIL = 50;
type JawabPeluang = { sejak: string | null; siap: boolean; rows: BarisPeluang[] };
function Peluang({ r, onBuka }: { r: Rinci; onBuka: (b: Buka) => void }) {
    const [d, setD] = useState<JawabPeluang | null>(null), [status, setStatus] = useState<"" | "memuat" | "gagal">(""), [principal, setPrincipal] = useState(""), [pilih, setPilih] = useState<string[]>([]), [batas, setBatas] = useState(PER_TAMPIL);
    async function muat() { setStatus("memuat"); const h = await baca(`${URL_NKA}?peluang=${r.akun.id}`, (j) => j as unknown as JawabPeluang, "Peluang listing gagal dimuat."); if (h.data) { setD(h.data); setStatus(""); } else setStatus("gagal"); }
    const rows = d?.rows.filter((x) => !principal || x.principal === principal) ?? [], dipilih = d?.rows.filter((x) => pilih.includes(x.kode)) ?? [], satu = new Set(dipilih.map((x) => x.principal)).size === 1;
    return (
        <Section title="Peluang listing" subtitle="Dibeli jaringan lain, belum pernah dibeli di sini" actions={!d && <Button busy={status === "memuat"} onClick={() => void muat()}>Cari peluang</Button>}>
            {status === "gagal" && <div className="fi-sect-in"><MessageStrip tone="neg">Peluang listing gagal dimuat. Tekan Cari peluang lagi.</MessageStrip></div>}
            {d && (!d.siap ? <EmptyState title="Pembeliannya belum bisa dibandingkan" message="Hubungkan sedikitnya satu gudang atau outlet ke kode Accurate, lalu minta orang lain mengesahkannya." />
                : d.rows.length === 0 ? <EmptyState title="Belum ada peluang listing" message="Peluang muncul bila sedikitnya dua jaringan lain membeli barang yang belum pernah dibeli di sini." />
                    : <div className="fi-sect-in grid gap-3">
                        <p className="fi-small" style={{ margin: 0 }}>Dibeli sedikitnya dua jaringan lain dalam {HARI.pantau} hari terakhir{d.sejak ? `, dan tidak ada pembelian di sini sejak ${tanggalWita(d.sejak)}` : ""}. Barang yang listing-nya sudah diurus tidak ditampilkan.</p>
                        <FormField label="Principal">{(a) => <select {...a} className="fi-input" value={principal} onChange={(e) => { setPrincipal(e.target.value); setPilih([]); setBatas(PER_TAMPIL); }}><option value="">Semua principal</option>{[...new Set(d.rows.map((x) => x.principal))].sort().map((v) => <option key={v}>{v}</option>)}</select>}</FormField>
                        <ul aria-label="Peluang listing" style={UL}>{rows.slice(0, batas).map((x) => {
                            const isi = <span className="grid min-w-0" style={{ overflowWrap: "anywhere" }}><b>{x.nama}</b><span className="fi-small">{x.kode}, {x.principal}. Dibeli {angka(x.jaringan)} jaringan lain, terakhir {tanggalWita(x.terakhir)}.{x.kosong ? " Stok kosong." : ""}</span></span>;
                            return <li key={`${x.kode}${x.principal}`} style={BARIS}>{r.hak.kelola ? <label className="fi-check"><input type="checkbox" checked={pilih.includes(x.kode)} onChange={(e) => setPilih(e.target.checked ? [...pilih, x.kode] : pilih.filter((v) => v !== x.kode))} />{isi}</label> : isi}</li>;
                        })}</ul>
                        {rows.length > batas && <div><Button onClick={() => setBatas(batas + PER_TAMPIL)}>Tampilkan lagi ({angka(rows.length - batas)} barang)</Button></div>}
                        {r.hak.kelola && <div className="fi-btnrow"><Button variant="primary" disabled={!satu} disabledReason={dipilih.length === 0 ? "Centang barangnya dulu" : "Pilih barang dari satu principal"} onClick={() => onBuka({ jenis: "urusan", principal: dipilih[0].principal, barang: dipilih.map((x) => ({ kode: x.kode, nama: x.nama })) })}>Buat urusan listing{dipilih.length > 0 ? ` (${angka(dipilih.length)} barang)` : ""}</Button></div>}
                    </div>)}
            {!d && status !== "gagal" && <div className="fi-sect-in"><p className="fi-small" style={{ margin: 0 }}>Dihitung dari faktur {HARI.pantau} hari terakhir saat tombolnya ditekan.</p></div>}
        </Section>
    );
}
