/*
 * Tujuan: Daftar dan rincian kasus antarbagian (P1.5, owner Q37-Q53): yang perlu ditindak akun ini dulu, dokumen terdampak dengan tautan ke layarnya,
 *   tindakan petugas, bantuan antar divisi, dan riwayat. Tidak ada tombol "selesai": pemeriksaan ulang yang menutup kasus.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/kasus, ./Pengaturan dan ./Hambatan (kepala bagian), ./Panduan, components/fiori.
 * Main Functions: Kasus (default), Rincian, DialogAksi, kirim. Side Effects: HTTP. Tombol mengikuti `aksi` dari server; server memeriksa ulang.
 */
"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, ListItem, MessageStrip, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { BarisKasus, RincianKasus } from "@/lib/kasus/db";
import { AKSI, DIVISI, DIVISI_SAH, JENIS, PRIORITAS, PRIORITAS_SAH, STATUS, TEKS_MAKS, TEKS_MIN, masihBuka, perluDilihat, type Aksi, type Divisi } from "@/lib/kasus/aturan";
import { hariIniWita, sebabHttp, waktuWita } from "@/lib/tampil";
import Hambatan from "./Hambatan";
import Panduan from "./Panduan";
import Pengaturan from "./Pengaturan";

const SARING = { saya: "Perlu tindakan saya", terbuka: "Semua yang terbuka", selesai: "Sudah selesai", hambatan: "Bagian yang saling menunggu" } as const;
type Saring = keyof typeof SARING;
type Daftar = { rows: BarisKasus[]; atur: boolean };
type Dokumen = RincianKasus["dokumen"][number];
const UL = { listStyle: "none", padding: 0, margin: 0 } as const, DOKUMEN_AWAL = 20;
const TINGKAT: Record<number, [Tone, string]> = { 1: ["warn", "Mendekati batas waktu"], 2: ["neg", "Lewat batas waktu"], 3: ["neg", "Lewat sehari kerja"], 4: ["neg", "Menghambat divisi lain"] };
const UNTUK = { kerja: "Milik Anda", ambil: "Antrean divisi Anda", jawab: "Menunggu jawaban Anda", awasi: "Lewat batas waktu" } as const;
const JEJAK: Record<string, string> = { dibuat: "Ditemukan", diperiksa: "Diperiksa ulang", selesai: "Selesai", dibuka_lagi: "Dibuka lagi", eskalasi: "Diteruskan", ditempatkan: "Ditempatkan", ambil: "Dikerjakan", catatan: "Catatan", minta_bantuan: "Minta bantuan", jawab_bantuan: "Bantuan dijawab",
    serahkan: "Diserahkan", terima_serah: "Diterima", tolak_serah: "Penyerahan ditolak", tarik_serah: "Penyerahan ditarik", tunggu: "Menunggu", lanjut: "Dilanjutkan", tugaskan: "Ditugaskan", prioritas: "Prioritas diubah", kecualikan: "Dikecualikan", batal_kecuali: "Pengecualian dibatalkan" };

export async function kirim(url: string, isi: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(isi) }).catch(() => { throw new Error(sebabHttp(0)); });
    const j = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof j.error === "string" ? j.error : sebabHttp(res.status));
    return j;
}
function Badge({ k }: { k: Pick<BarisKasus, "status" | "tingkat"> }) {
    const [tone, teks] = k.status === "menunggu" && k.tingkat === 1 ? ["warn" as const, "Tindak lanjut hari ini"] : TINGKAT[k.tingkat] ?? [STATUS[k.status].tone, STATUS[k.status].label];
    return <StatusBadge tone={tone}>{teks}</StatusBadge>;
}

export default function Kasus({ idAwal, aturAwal }: { idAwal: number | null; aturAwal: boolean }) {
    const [saring, setSaring] = useState<Saring | null>(idAwal ? "terbuka" : null), selesai = saring === "selesai";
    const [load, ulang] = useLoad(useCallback(() => baca(`/api/kasus${selesai ? "?selesai=1" : ""}`, (j) => j as unknown as Daftar, "Daftar kasus gagal dimuat."), [selesai]));
    const [pilih, setPilih] = useState(idAwal), [atur, setAtur] = useState(aturAwal), [kabar, setKabar] = useState(""), [putaran, setPutaran] = useState(0);
    const d = load.data, milikku = (k: BarisKasus) => k.untuk !== null && perluDilihat(k);
    // Tanpa tugas sendiri, pembaca langsung melihat semua yang terbuka.
    const pakai: Saring = saring ?? (d && !d.rows.some(milikku) ? "terbuka" : "saya");
    const rows = d?.rows.filter((k) => pakai !== "saya" || milikku(k)) ?? [], k = d?.rows.find((x) => x.id === pilih) ?? null;
    const alamat = (id: number | null, a: boolean) => { setPilih(id); setAtur(a); window.history.replaceState(null, "", a ? "/kasus?lihat=atur" : id ? `/kasus?id=${id}` : "/kasus"); };
    const berubah = (teks: string) => { setKabar(teks); setPutaran((n) => n + 1); ulang(); };

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Operasional Sales</span></li><li><span aria-current="page">Kasus Antar Bagian</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Kasus Antar Bagian</h1>{(d?.atur || atur) && <Button onClick={() => alamat(null, !atur)}>{atur ? "Kembali ke daftar" : "Petugas dan pemeriksaan"}</Button>}</div>
            <p>{atur ? "Tentukan siapa yang mengerjakan tiap divisi, siapa penggantinya saat cuti, dan pemeriksaan mana yang berjalan." : "Satu kasus untuk satu sebab, lengkap dengan dokumen yang terdampak. Kasus selesai sendiri begitu pemeriksaan ulang tidak menemukan masalahnya lagi."}</p>
            {!atur && <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={pakai} onChange={(e) => { setSaring(e.target.value as Saring); setPilih(null); }}>{Object.entries(SARING).filter(([v]) => v !== "hambatan" || d?.atur).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</FormField>}
        </header>
    );
    const strip = kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>;
    if (atur) return <div className="fi-page">{kepala}{strip}<Pengaturan onBerubah={berubah} /></div>;
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Daftar kasus belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat kasus" />}</div>;
    if (pakai === "hambatan") return <div className="fi-page">{kepala}{strip}<Hambatan onBuka={(id, tutup) => { setSaring(tutup ? "selesai" : "terbuka"); alamat(id, false); }} /></div>;
    const daftar = (
        <Section title="Daftar kasus" subtitle={`${rows.length} kasus${selesai ? " terakhir" : ""}`}>
            {rows.length === 0 ? <EmptyState title={pakai === "saya" ? "Tidak ada yang menunggu Anda" : selesai ? "Belum ada kasus selesai" : "Tidak ada kasus terbuka"}
                message={pakai === "terbuka" ? "Kasus dibuat dari pemeriksaan otomatis yang dinyalakan kepala bagian." : undefined} /> : (
                <ul aria-label="Daftar kasus" style={UL}>{rows.map((x) => (
                    <li key={x.id}><ListItem current={x.id === pilih} onClick={() => alamat(x.id, false)} doc={x.nomor} amount={PRIORITAS[x.prioritas].label} title={x.judul} badge={<Badge k={x} />}
                        meta={[x.masalah ? `${x.masalah} dokumen` : `${x.dokumen} dokumen beres`, x.untuk ? UNTUK[x.untuk] : x.picNama ?? DIVISI[x.divisi], x.tenggat && `batas waktu ${waktuWita(x.tenggat)}`].filter(Boolean).join(" · ")} /></li>))}</ul>
            )}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}{strip}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={pilih ? <Rincian key={pilih} id={pilih} putaran={putaran} onBerubah={berubah} /> : <EmptyState title="Pilih kasus di daftar" message="Dokumen terdampak, tindakan, dan riwayatnya tampil di sini." />}
                detailOpen={pilih !== null && (k !== null || rows.length === 0 || load.status === "siap")} onBack={() => alamat(null, false)} listLabel="Daftar kasus" detailLabel="Rincian kasus" />
        </div>
    );
}

function Rincian({ id, putaran, onBerubah }: { id: number; putaran: number; onBerubah: (teks: string) => void }) {
    // `putaran` masuk kunci loader: sesudah tindakan, rinciannya dibaca ulang tanpa membuang yang tampil.
    const [load, ulang] = useLoad(useCallback(() => { void putaran; return baca(`/api/kasus?id=${id}`, (j) => j as unknown as RincianKasus, "Rincian kasus gagal dimuat."); }, [id, putaran]), { pertahankan: true });
    const [aksi, setAksi] = useState<{ aksi: Aksi; dokumen?: Dokumen; bantuanId?: number } | null>(null), [semua, setSemua] = useState(false), [usul, setUsul] = useState(false), [periksa, setPeriksa] = useState<{ sibuk?: boolean; galat?: string }>({});
    const r = load.data;
    if (!r) return <div className="px-3">{load.status === "galat" ? <ErrorState title="Kasus belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat rincian kasus" />}</div>;
    const k = r.kasus, dok = semua ? r.dokumen : r.dokumen.slice(0, DOKUMEN_AWAL), boleh = (a: Aksi) => r.aksi.includes(a), bantuanSaya = r.bantuan.filter((b) => b.status === "diminta");
    const tombol = (["ambil", "terima_serah", "lanjut", "tolak_serah", "tarik_serah", "minta_bantuan", "tunggu", "serahkan", "tugaskan", "prioritas", "catatan"] as Aksi[]).filter(boleh);
    async function periksaUlang() {
        setPeriksa({ sibuk: true });
        try { const h = await kirim("/api/kasus", { id, aksi: "periksa" }); setPeriksa({}); onBerubah(h.selesai ? `${k.nomor} selesai: masalahnya tidak ditemukan lagi.` : `${k.nomor} sudah diperiksa ulang. Masih ada dokumen yang bermasalah.`); }
        catch (e) { setPeriksa({ galat: e instanceof Error ? e.message : "Pemeriksaan gagal." }); }
    }
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{k.judul}</h2><Badge k={k} /></div>
                <dl className="fi-attrs">
                    <div><dt>Nomor</dt><dd>{k.nomor}{k.dibukaKe > 1 ? `, dibuka ${k.dibukaKe} kali` : ""}</dd></div>
                    <div><dt>Penanggung jawab</dt><dd>{k.picNama ? `${k.picNama}, ${DIVISI[k.divisi]}` : `Antrean ${DIVISI[k.divisi]}`}</dd></div>
                    {k.principal && <div><dt>Principal</dt><dd>{k.principal}</dd></div>}
                    <div><dt>Prioritas</dt><dd>{PRIORITAS[k.prioritas].label}</dd></div>
                    <div><dt>{k.selesaiPada ? "Selesai" : k.status === "terbuka" ? "Mulai paling lambat" : k.status === "menunggu" ? "Tindak lanjut" : "Selesai paling lambat"}</dt><dd>{waktuWita(k.selesaiPada ?? k.tenggat)}</dd></div>
                    <div><dt>Umur</dt><dd>{k.umur}{k.menungguEksternal !== "0 menit" ? `, menunggu pihak luar ${k.menungguEksternal}` : ""}{k.menungguInternal !== "0 menit" ? `, menunggu divisi lain ${k.menungguInternal}` : ""}</dd></div>
                </dl>
            </header>
            <div className="grid gap-3 px-3">
                {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                {k.serah && <MessageStrip tone="warn" title={`Diserahkan ke ${DIVISI[k.serah.divisi]}, menunggu diterima.`}>{k.serah.nama}: {k.serah.alasan}</MessageStrip>}
                {k.status === "menunggu" && <MessageStrip tone="info" title={`Menunggu ${k.tungguSiapa}.`}>Ditindaklanjuti {waktuWita(k.tindakLanjut)}.</MessageStrip>}
                <Section id="tindakan" title="Tindakan" subtitle={JENIS[k.jenis].label}>
                    <div className="fi-sect-in grid gap-2">
                        {masihBuka(k.status) && (r.pemeriksaan.aktif ? <p style={{ margin: 0 }}>Betulkan sumber masalahnya di layar dokumennya, lalu periksa ulang. Tanpa ditekan pun sistem memeriksa sendiri sesuai jadwal.{r.pemeriksaan.okPada ? ` Terakhir berhasil diperiksa ${waktuWita(r.pemeriksaan.okPada)}.` : ""}</p>
                            : <MessageStrip tone="warn" title="Pemeriksaannya sedang dijeda.">Status dokumen di bawah tidak berubah sampai kepala bagian menyalakannya lagi.</MessageStrip>)}
                        {masihBuka(k.status) && r.pemeriksaan.aktif && r.pemeriksaan.galat && <MessageStrip tone="neg" title="Pemeriksaan terakhir gagal.">Status dokumen di bawah adalah hasil sebelumnya.</MessageStrip>}
                        <div className="fi-btnrow">
                            {tombol.map((a, i) => <Button key={a} variant={i === 0 && ["ambil", "terima_serah", "lanjut"].includes(a) ? "primary" : "secondary"} onClick={() => setAksi({ aksi: a })}>{AKSI[a]}…</Button>)}
                            {masihBuka(k.status) && r.pemeriksaan.aktif && <Button busy={periksa.sibuk} onClick={periksaUlang}>Periksa ulang</Button>}
                        </div>
                        {periksa.galat && <p className="fi-msg" role="alert">{periksa.galat}</p>}
                    </div>
                </Section>
                <Section id="dokumen" title="Dokumen terdampak" subtitle={`${k.masalah} bermasalah dari ${k.dokumen}`}>
                    <div className="fi-sect-in grid gap-2">
                        <ul aria-label="Dokumen terdampak" className="grid gap-2" style={UL}>{dok.map((x) => (
                            <li key={x.ref} className="grid gap-1">
                                <span className="fi-btnrow" style={{ justifyContent: "space-between" }}>
                                    {x.tautan ? <Link href={x.tautan} prefetch={false} style={{ overflowWrap: "anywhere" }}>{x.label}</Link> : <b style={{ overflowWrap: "anywhere" }}>{x.label}</b>}
                                    <StatusBadge tone={x.status === "bermasalah" ? "warn" : x.status === "beres" ? "pos" : "neu"}>{x.status === "bermasalah" ? x.kali > 1 ? `Muncul ${x.kali} kali` : "Bermasalah" : x.status === "beres" ? "Beres" : "Dikecualikan"}</StatusBadge>
                                </span>
                                {x.rincian && <span className="fi-small fi-muted" style={{ overflowWrap: "anywhere" }}>{x.rincian}</span>}
                                {x.pengecualian && <span className="fi-small">Dikecualikan {x.pengecualian.nama}: {x.pengecualian.alasan}</span>}
                                {x.status === "bermasalah" && boleh("kecualikan") && <span><Button variant="tertiary" aria-label={`Kecualikan ${x.label}`} onClick={() => setAksi({ aksi: "kecualikan", dokumen: x })}>Kecualikan…</Button></span>}
                                {x.status === "dikecualikan" && boleh("batal_kecuali") && <span><Button variant="tertiary" aria-label={`Batalkan pengecualian ${x.label}`} onClick={() => setAksi({ aksi: "batal_kecuali", dokumen: x })}>Batalkan pengecualian…</Button></span>}
                            </li>))}</ul>
                        {!semua && r.dokumen.length > DOKUMEN_AWAL && <span><Button onClick={() => setSemua(true)}>Tampilkan {r.dokumen.length} dokumen</Button></span>}
                        {semua && k.dokumen > r.dokumen.length && <p className="fi-small fi-muted" style={{ margin: 0 }}>{r.dokumen.length} dari {k.dokumen} dokumen ditampilkan, yang bermasalah dulu.</p>}
                    </div>
                </Section>
                {r.panduan && <Section id="panduan" title="Panduan dari kasus ini"><div className="fi-sect-in">{r.panduan === "sudah" ? <p style={{ margin: 0 }}>Sudah diusulkan. Penanggung jawab panduan yang memeriksa dan mengesahkannya.</p> : <><p style={{ margin: 0 }}>Kalau cara menyelesaikannya berguna lagi, usulkan menjadi panduan supaya kasus serupa lebih cepat ditangani.</p><span><Button onClick={() => setUsul(true)}>Usulkan panduan…</Button></span></>}</div></Section>}
                {r.bantuan.length > 0 && (
                    <Section id="bantuan" title="Bantuan divisi lain" subtitle={bantuanSaya.length ? `${bantuanSaya.length} menunggu jawaban` : "Semua sudah dijawab"}>
                        <div className="fi-sect-in"><ul aria-label="Bantuan divisi lain" className="grid gap-2" style={UL}>{r.bantuan.map((b) => (
                            <li key={b.id} className="fi-small"><b>{DIVISI[b.divisi]}</b> diminta {b.pemintaNama}, {waktuWita(b.dimintaPada)}: {b.permintaan}
                                {b.jawaban && <p style={{ margin: "4px 0 0" }}>Jawaban {b.penjawabNama}: {b.jawaban}</p>}
                                {b.status === "tidak_perlu" && <p className="fi-muted" style={{ margin: "4px 0 0" }}>Tidak perlu dijawab, kasusnya sudah selesai.</p>}
                                {b.bisaJawab && <p style={{ margin: "4px 0 0" }}><Button onClick={() => setAksi({ aksi: "jawab_bantuan", bantuanId: b.id })}>Jawab…</Button></p>}</li>))}</ul></div>
                    </Section>)}
                <Section id="riwayat" title="Riwayat">
                    <div className="fi-sect-in"><ul className="fi-berkas" aria-label="Riwayat kasus">{r.riwayat.map((x) => (
                        <li key={x.id} className="fi-small" style={{ overflowWrap: "anywhere" }}><span><b>{JEJAK[x.jenis] ?? x.jenis}</b>, {x.nama}, {waktuWita(x.pada)}{x.isi ? `. ${x.isi}` : ""}</span></li>))}</ul></div>
                </Section>
            </div>
            {usul && <Panduan r={r} onTutup={() => setUsul(false)} onSelesai={(t) => { setUsul(false); onBerubah(t); }} />}
            {aksi && <DialogAksi r={r} {...aksi} onTutup={() => setAksi(null)} onSelesai={onBerubah} />}
        </div>
    );
}

const AKIBAT: Partial<Record<Aksi, string>> = {
    ambil: "Anda menjadi penanggung jawab. Batas waktunya dihitung sejak kasus dibuka, bukan sejak diambil", minta_bantuan: "Anda tetap penanggung jawabnya. Divisi itu bisa melihat kasus ini dan menjawabnya",
    serahkan: "Anda tetap penanggung jawab sampai divisi itu menerimanya", terima_serah: "Kasus ini pindah ke divisi Anda, dan Anda penanggung jawabnya", tolak_serah: "Kasus tetap di penanggung jawab sekarang", tarik_serah: "Kasus tetap di penanggung jawab sekarang",
    tunggu: "Batas waktunya berhenti dulu, tetapi umur kasus tetap dihitung", lanjut: "Batas waktunya berjalan lagi", prioritas: "Batas waktunya dihitung ulang dari sekarang",
    kecualikan: "Dokumen ini tidak dihitung lagi di kasus ini, walaupun masih bermasalah. Bila tidak ada yang tersisa, kasusnya ditutup pemeriksaan berikutnya", batal_kecuali: "Dokumen ini dinilai lagi di pemeriksaan berikutnya",
};
const TANPA_CATATAN: Aksi[] = ["ambil", "lanjut", "terima_serah", "tugaskan"];
function DialogAksi({ r, aksi, dokumen, bantuanId, onTutup, onSelesai }: { r: RincianKasus; aksi: Aksi; dokumen?: Dokumen; bantuanId?: number; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const k = r.kasus, [catatan, setCatatan] = useState(""), [divisi, setDivisi] = useState<Divisi | "">(""), [pihak, setPihak] = useState("eksternal"), [siapa, setSiapa] = useState(""), [tanggal, setTanggal] = useState(""),
        [userId, setUserId] = useState(""), [prioritas, setPrioritas] = useState("");
    const wajib = !TANPA_CATATAN.includes(aksi), keDivisi = aksi === "minta_bantuan" || aksi === "serahkan";
    const kurang = keDivisi && !divisi ? "Pilih divisinya" : aksi === "tunggu" && siapa.trim().length < 3 ? "Isi siapa yang ditunggu" : aksi === "tunggu" && !tanggal ? "Isi tanggal tindak lanjut" : aksi === "tugaskan" && !userId ? "Pilih petugasnya"
        : aksi === "prioritas" && !prioritas ? "Pilih prioritasnya" : wajib && catatan.trim().length < TEKS_MIN ? `Tulis keterangannya, minimal ${TEKS_MIN} huruf` : undefined;
    async function jalan() {
        await kirim("/api/kasus", { id: k.id, aksi, catatan: catatan.trim(), ...(keDivisi ? { divisi } : {}), ...(aksi === "tunggu" ? { pihak, siapa: siapa.trim(), tindakLanjut: tanggal } : {}), ...(aksi === "tugaskan" ? { userId } : {}),
            ...(aksi === "prioritas" ? { prioritas } : {}), ...(dokumen ? { ref: dokumen.ref } : {}), ...(bantuanId ? { bantuanId } : {}) });
        onTutup();
        onSelesai(`${k.nomor}: ${(JEJAK[aksi] ?? AKSI[aksi]).toLowerCase()}, tersimpan.`);
    }
    const pilihan = (label: string, nilai: string, ubah: (v: string) => void, isi: [string, string][]) => <FormField label={label} required>{(a) => <select {...a} className="fi-input" value={nilai} onChange={(e) => ubah(e.target.value)}><option value="">Pilih</option>{isi.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</FormField>;
    return (
        <ConfirmDialog open onClose={onTutup} title={`${AKSI[aksi]}${dokumen ? `: ${dokumen.label}` : ` ${k.nomor}`}`} confirmLabel={AKSI[aksi]} onConfirm={jalan} confirmDisabled={kurang}
            facts={[["Kasus", k.judul], ...(AKIBAT[aksi] ? [["Akibat", AKIBAT[aksi]!] as [string, string]] : [])]}>
            {keDivisi && pilihan("Divisi", divisi, (v) => setDivisi(v as Divisi), DIVISI_SAH.filter((d) => aksi === "serahkan" || d !== k.divisi).map((d) => [d, DIVISI[d]]))}
            {aksi === "tugaskan" && (r.calon.length ? pilihan("Petugas", userId, setUserId, r.calon.filter((c) => c.id !== k.picId).map((c) => [c.id, c.nama])) : <p className="fi-small">Belum ada akun yang punya izin {DIVISI[k.divisi]}. Tambahkan di Kelola Akses Grup.</p>)}
            {aksi === "prioritas" && pilihan("Prioritas", prioritas, setPrioritas, PRIORITAS_SAH.filter((p) => p !== k.prioritas).map((p) => [p, PRIORITAS[p].label]))}
            {aksi === "tunggu" && <>
                <FormField label="Yang ditunggu" required>{(a) => <select {...a} className="fi-input" value={pihak} onChange={(e) => setPihak(e.target.value)}><option value="eksternal">Pihak luar (principal, toko, bank)</option><option value="internal">Divisi atau atasan sendiri</option></select>}</FormField>
                <FormField label="Nama yang ditunggu" required>{(a) => <input {...a} className="fi-input" maxLength={120} value={siapa} onChange={(e) => setSiapa(e.target.value)} />}</FormField>
                <FormField label="Tanggal tindak lanjut" required help="Kasus muncul lagi di daftar Anda pada hari itu.">{(a) => <input {...a} type="date" className="fi-input" min={hariIniWita()} value={tanggal} onChange={(e) => setTanggal(e.target.value)} />}</FormField>
            </>}
            {(wajib || aksi === "tugaskan") && <FormField label={aksi === "catatan" ? "Catatan" : wajib ? "Keterangan" : "Catatan (boleh kosong)"} required={wajib}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={TEKS_MAKS} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>}
        </ConfirmDialog>
    );
}
