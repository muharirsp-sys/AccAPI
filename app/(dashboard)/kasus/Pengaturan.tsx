/*
 * Tujuan: Pengaturan kasus untuk kepala bagian (P1.5): pemeriksaan otomatis (lihat dampaknya dulu, nyalakan, jeda; Q841, Q842), petugas resmi dan pengganti cuti
 *   (Q40, Q41), dan beban kerja per petugas (Q50).
 * Caller: ./Kasus.tsx. Dependensi: GET|POST /api/kasus/atur, components/fiori. Main Functions: Pengaturan (default), DialogNyala, DialogPetugas. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { DataAtur, Pratinjau } from "@/lib/kasus/db";
import { BARU_MAKS, DICATAT_ORANG, DIVISI, DIVISI_SAH, JENIS, TEKS_MIN, type Divisi } from "@/lib/kasus/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { kirim } from "./Kasus";

const URL_ATUR = "/api/kasus/atur", UL = { listStyle: "none", padding: 0, margin: 0 } as const;
type Sapuan = DataAtur["sapuan"][number];
type Petugas = DataAtur["petugas"][number];
const masa = (p: Petugas) => (p.penggantiNama ? `${p.penggantiNama}, ${tanggalWita(p.penggantiDari)} sampai ${tanggalWita(p.penggantiSampai)}` : "");

export default function Pengaturan({ onBerubah }: { onBerubah: (teks: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(URL_ATUR, (j) => j as unknown as DataAtur, "Pengaturan gagal dimuat."), []));
    const [nyala, setNyala] = useState<Sapuan | null>(null), [jeda, setJeda] = useState<Sapuan | null>(null), [petugas, setPetugas] = useState<Petugas | "baru" | null>(null), [hapus, setHapus] = useState<Petugas | null>(null);
    const d = load.data, selesai = (teks: string) => { ulang(); onBerubah(teks); };
    if (!d) return load.status === "galat" ? <ErrorState title="Pengaturan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat pengaturan" />;
    const kosong = DIVISI_SAH.filter((v) => d.calon[v].length === 0);
    return (
        <div className="grid gap-3">
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {kosong.length > 0 && <MessageStrip tone="warn" title="Belum ada akun untuk divisi ini:">{kosong.map((v) => DIVISI[v]).join(", ")}. Kasusnya menumpuk di antrean sampai grupnya diberi izin Kasus Antar Bagian di Kelola Akses Grup.</MessageStrip>}
            <Section id="pemeriksaan" title="Pemeriksaan otomatis" subtitle={`${d.sapuan.filter((s) => s.aktif).length} dari ${d.sapuan.length} menyala`}>
                <div className="fi-sect-in"><ul aria-label="Pemeriksaan otomatis" className="grid gap-3" style={UL}>{d.sapuan.map((s) => (
                    <li key={s.jenis} className="grid gap-1">
                        <span className="fi-btnrow" style={{ justifyContent: "space-between" }}><b>{JENIS[s.jenis].label}</b><StatusBadge tone={s.galat ? "neg" : s.aktif ? "pos" : "neu"}>{s.galat ? "Gagal diperiksa" : s.aktif ? "Menyala" : s.ubah ? "Dijeda" : "Belum dinyalakan"}</StatusBadge></span>
                        <span className="fi-small fi-muted">{JENIS[s.jenis].isi} Diperiksa tiap {JENIS[s.jenis].tiap} menit, 07.00 sampai 21.00.{s.okPada ? ` Terakhir berhasil ${waktuWita(s.okPada)}.` : ""}</span>
                        {s.galat && <span className="fi-small fi-why">Sebab: {s.galat}. Kasus yang ada tidak diubah selama pemeriksaannya gagal.</span>}
                        {!s.aktif && s.ubah && <span className="fi-small">Dijeda {s.ubah.nama}, {waktuWita(s.ubah.pada)}: {s.ubah.alasan}</span>}
                        <span className="fi-btnrow">{(!s.aktif || s.galat) && <Button aria-label={`Lihat dampak ${JENIS[s.jenis].label}`} onClick={() => setNyala(s)}>{s.aktif ? "Lihat dampak dan periksa lagi…" : "Lihat dampak dan nyalakan…"}</Button>}
                            {s.aktif && !DICATAT_ORANG.includes(s.jenis) && <Button aria-label={`Jeda ${JENIS[s.jenis].label}`} onClick={() => setJeda(s)}>Jeda…</Button>}</span>
                    </li>))}</ul></div>
            </Section>
            <Section id="petugas" title="Petugas resmi" subtitle="Kasus baru langsung menjadi tugasnya" actions={<Button onClick={() => setPetugas("baru")}>Tambah petugas…</Button>}>
                {d.petugas.length === 0 ? <EmptyState title="Belum ada petugas" message="Tanpa petugas, kasus masuk antrean divisinya dan siapa pun di divisi itu bisa mengambilnya." />
                    : <ResponsiveTable title="Petugas" rows={d.petugas} rowKey={(p) => String(p.id)} empty={{ title: "Belum ada petugas" }}
                        columns={[{ key: "divisi", header: "Divisi", cell: (p) => DIVISI[p.divisi] }, { key: "principal", header: "Principal", cell: (p) => p.principal || "Semua" }, { key: "nama", header: "Petugas", cell: (p) => p.nama },
                            { key: "ganti", header: "Pengganti", cell: (p) => masa(p) || "Tidak ada", secondary: true },
                            { key: "aksi", header: "Tindakan", cell: (p) => <span className="fi-btnrow"><Button variant="tertiary" aria-label={`Ubah petugas ${DIVISI[p.divisi]} ${p.principal}`} onClick={() => setPetugas(p)}>Ubah…</Button><Button variant="tertiary" aria-label={`Hapus petugas ${DIVISI[p.divisi]} ${p.principal}`} onClick={() => setHapus(p)}>Hapus…</Button></span> }]}
                        mobileItem={(p) => <div><ListItem nama={p.nama} title={DIVISI[p.divisi]} meta={`${p.principal || "Semua principal"}${masa(p) ? ` · pengganti ${masa(p)}` : ""}`} /><span className="fi-btnrow px-3"><Button variant="tertiary" onClick={() => setPetugas(p)}>Ubah…</Button><Button variant="tertiary" onClick={() => setHapus(p)}>Hapus…</Button></span></div>} />}
            </Section>
            <Section id="beban" title="Beban kerja" subtitle={`${d.beban.reduce((n, b) => n + b.terbuka, 0)} kasus terbuka`}>
                {d.beban.length === 0 ? <EmptyState title="Tidak ada kasus terbuka" /> : <div className="fi-sect-in"><KeyValues items={d.beban.map((b) => [b.nama, `${b.terbuka} kasus${b.lewat ? `, ${b.lewat} lewat batas waktu` : ""}${b.menunggu ? `, ${b.menunggu} menunggu` : ""}`])} /></div>}
            </Section>
            {nyala && <DialogNyala s={nyala} onTutup={() => setNyala(null)} onSelesai={selesai} onGagal={ulang} />}
            {jeda && <ConfirmDialog open onClose={() => setJeda(null)} title={`Jeda ${JENIS[jeda.jenis].label.toLowerCase()}?`} confirmLabel="Jeda" reason={{ label: "Alasan", min: TEKS_MIN }}
                facts={[["Akibat", "Tidak ada kasus baru dari pemeriksaan ini, dan kasus yang ada tidak tertutup sendiri sampai dinyalakan lagi"]]}
                onConfirm={async (alasan) => { await kirim(URL_ATUR, { apa: "sapuan", jenis: jeda.jenis, aktif: false, alasan }); setJeda(null); selesai(`${JENIS[jeda.jenis].label}: dijeda.`); }} />}
            {petugas && <DialogPetugas d={d} p={petugas === "baru" ? null : petugas} onTutup={() => setPetugas(null)} onSelesai={selesai} />}
            {hapus && <ConfirmDialog open onClose={() => setHapus(null)} title={`Hapus ${hapus.nama} dari petugas ${DIVISI[hapus.divisi]}?`} confirmLabel="Hapus" tone="negative"
                facts={[["Akibat", "Kasus yang belum dikerjakan pindah ke petugas lain atau antrean divisi. Yang sudah dikerjakan, atau dipilihkan kepala bagian kepadanya, tetap padanya"]]}
                onConfirm={async () => { await kirim(URL_ATUR, { apa: "hapus_petugas", id: hapus.id }); setHapus(null); selesai(`${hapus.nama} dihapus dari petugas ${DIVISI[hapus.divisi]}.`); }} />}
        </div>
    );
}

/** Menyalakan hanya dari pratinjau yang berhasil dibaca (Q841). */
function DialogNyala({ s, onTutup, onSelesai, onGagal }: { s: Sapuan; onTutup: () => void; onSelesai: (teks: string) => void; onGagal: () => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_ATUR}?pratinjau=${s.jenis}`, (j) => j as unknown as Pratinjau, "Pratinjau gagal dimuat."), [s.jenis])), p = load.data;
    return (
        <ConfirmDialog open onClose={onTutup} title={JENIS[s.jenis].label} confirmLabel={s.aktif ? "Periksa sekarang" : "Nyalakan"} confirmDisabled={p ? undefined : "Dampaknya belum terbaca"} alasanTerlihat={false}
            onConfirm={async () => {
                // Bisa sudah menyala walau putaran pertamanya gagal: daftarnya dibaca ulang supaya keadaannya benar.
                await kirim(URL_ATUR, { apa: "sapuan", jenis: s.jenis, aktif: true, dilihat: p?.baru ?? 0 }).catch((e) => { onGagal(); throw e; });
                onTutup(); onSelesai(`${JENIS[s.jenis].label}: menyala dan sudah diperiksa sekali.`); }}>
            {!p ? load.status === "galat" ? <ErrorState title="Dampaknya belum bisa dihitung" message={load.error} onRetry={ulang} /> : <Skeleton rows={4} label="Menghitung dampak" /> : <>
                {p.baru > BARU_MAKS && <MessageStrip tone="warn" title={`${p.baru} kasus baru sekaligus.`}>Pastikan sumber datanya benar sebelum melanjutkan. Jumlah sebanyak ini sering berarti datanya yang rusak.</MessageStrip>}
                <KeyValues items={[["Kasus baru", String(p.baru)], ["Dokumen terkait", String(p.dokumen)], ["Kasus yang tertutup", String(p.selesai)], ["Kasus yang dibuka lagi", String(p.dibukaLagi)], ["Dokumen Accurate berubah", "0"]]} />
                {p.contoh.length > 0 && <ul aria-label="Kasus yang akan dibuat" className="fi-berkas">{p.contoh.map((x, i) => <li key={i} className="fi-small"><b>{x.judul}</b> · {DIVISI[x.divisi]}, {x.dokumen} dokumen</li>)}</ul>}
                {p.baru > p.contoh.length && <p className="fi-small fi-muted" style={{ margin: 0 }}>{p.contoh.length} dari {p.baru} kasus ditampilkan, yang dokumennya terbanyak dulu.</p>}
            </>}
        </ConfirmDialog>
    );
}

function DialogPetugas({ d, p, onTutup, onSelesai }: { d: DataAtur; p: Petugas | null; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [divisi, setDivisi] = useState<Divisi | "">(p?.divisi ?? ""), [principal, setPrincipal] = useState(p?.principal ?? ""), [userId, setUserId] = useState(p?.userId ?? ""), [ganti, setGanti] = useState(p?.penggantiId ?? ""),
        [dari, setDari] = useState(p?.penggantiDari ?? ""), [sampai, setSampai] = useState(p?.penggantiSampai ?? "");
    const calon = divisi ? d.calon[divisi] : [], orang = (kecuali: string) => calon.filter((c) => c.id !== kecuali).map((c) => <option key={c.id} value={c.id}>{c.nama}</option>);
    const kurang = !divisi ? "Pilih divisinya" : !userId ? "Pilih petugasnya" : ganti && (!dari || !sampai) ? "Isi masa penggantinya" : ganti && dari > sampai ? "Tanggal akhirnya sebelum tanggal mulai" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={p ? `Ubah petugas ${DIVISI[p.divisi]}` : "Tambah petugas"} confirmLabel="Simpan" confirmDisabled={kurang}
            onConfirm={async () => { await kirim(URL_ATUR, { apa: "petugas", divisi, principal, userId, ...(ganti ? { penggantiId: ganti, dari, sampai } : {}) }); onTutup(); onSelesai("Petugas tersimpan."); }}>
            <FormField label="Divisi" required>{(a) => <select {...a} className="fi-input" value={divisi} disabled={p !== null} onChange={(e) => { setDivisi(e.target.value as Divisi); setUserId(""); setGanti(""); }}><option value="">Pilih</option>{DIVISI_SAH.map((v) => <option key={v} value={v}>{DIVISI[v]}</option>)}</select>}</FormField>
            <FormField label="Principal" help="Petugas satu principal didahulukan dari petugas semua principal.">{(a) => <select {...a} className="fi-input" value={principal} disabled={p !== null} onChange={(e) => setPrincipal(e.target.value)}><option value="">Semua principal</option>{[...new Set([...d.principal, ...(principal ? [principal] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}</select>}</FormField>
            <FormField label="Petugas" required help={divisi && !calon.length ? `Belum ada akun yang punya izin ${DIVISI[divisi]}.` : undefined}>{(a) => <select {...a} className="fi-input" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Pilih</option>{orang("")}</select>}</FormField>
            <FormField label="Pengganti selama cuti" help="Harus sudah punya izin divisi yang sama. Sesudah masanya habis, tugas baru kembali ke petugas.">{(a) => <select {...a} className="fi-input" value={ganti} onChange={(e) => setGanti(e.target.value)}><option value="">Tidak ada</option>{orang(userId)}</select>}</FormField>
            {ganti && <><FormField label="Mulai menggantikan" required>{(a) => <input {...a} type="date" className="fi-input" value={dari} onChange={(e) => setDari(e.target.value)} />}</FormField>
                <FormField label="Terakhir menggantikan" required>{(a) => <input {...a} type="date" className="fi-input" value={sampai} onChange={(e) => setSampai(e.target.value)} />}</FormField></>}
        </ConfirmDialog>
    );
}
