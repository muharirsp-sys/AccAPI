/*
 * Tujuan: Absen masuk dan pulang dari ponsel (owner Q360-Q362): lokasi dibaca sekali saat ditekan, absen di luar kantor menyebut kegiatannya, dan tanpa sinyal disimpan dulu di ponsel. Karyawan tidak bisa membetulkan absennya sendiri (Q367).
 * Caller: ./Saya. Dependensi: ./antrean, lib/form-kontrol/location, lib/hr/aturan (KEGIATAN). Main Functions: Absen (default). Side Effects: GPS, HTTP, localStorage.
 */
"use client";

import { useState } from "react";
import { IsianPanjang } from "@/app/(dashboard)/tutup-buku/bersama";
import { pesan } from "@/app/(dashboard)/gudang/bersama";
import { Pilih, hariTanggal, jam, ketSusulan, uuid } from "@/app/(dashboard)/karyawan/bersama";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { ConfirmDialog } from "@/components/fiori/interactive";
import { PESAN_GPS_KUNJUNGAN, ambilLokasiKunjungan } from "@/lib/form-kontrol/location";
import { KEGIATAN } from "@/lib/hr/aturan";
import type { isiSaya } from "@/lib/hr/saya";
import { waktuWita } from "@/lib/tampil";
import { buangAntre, kirimLangsung, simpanAntre, useAntrean, type AbsenAntre } from "./antrean";

export type HariSaya = Extract<Awaited<ReturnType<typeof isiSaya>>, { saldo: unknown }>["hari"][number];
type Dialog = { l: AbsenAntre; jenis: "lokasi" | "kegiatan" | "buang"; teks: string; luring: boolean };
/** `hari` kosong = data belum terbaca (tanpa sinyal); absen tetap bisa ditekan. */
export default function Absen({ akun, hari, hariIni, onJadi }: { akun: string; hari?: HariSaya; hariIni: string; onJadi: () => void }) {
    const antrean = useAntrean(akun, onJadi), [sibuk, setSibuk] = useState(""), [jalan, setJalan] = useState(""), [di, setDi] = useState<Dialog | null>(null), [kabar, setKabar] = useState<{ tone: "pos" | "neg" | "info"; teks: string } | null>(null);
    const catatan = hari?.catatan ?? [], ada = (arah: "masuk" | "pulang") => catatan.some((c) => c.arah === arah && c.sumber !== "mesin") || antrean.some((l) => l.arah === arah && (!l.gagal || l.luarKantor) && waktuWita(l.pada).slice(0, 10) === waktuWita(new Date().toISOString()).slice(0, 10)), masuk = ada("masuk"), pulang = ada("pulang"), menunggu = antrean.some((l) => l.arah === "masuk" && l.luarKantor);
    /** Disimpan sebelum dikirim, jadi aplikasi yang tertutup di tengah jalan tidak menghilangkan absennya. Kiriman ulangnya memakai id yang sama. */
    async function kirim(l: AbsenAntre, luring: boolean) {
        const ini = `Absen ${l.arah}`, simpan = (x: string, tunggu?: string) => { simpanAntre({ ...l, gagal: undefined, luarKantor: undefined, tunggu }); setDi(null); setKabar({ tone: "info", teks: `${ini} pukul ${jam(l.pada)} WITA tersimpan di ponsel. ${x}` }); };
        if (antrean.some((x) => x.id !== l.id && x.pada < l.pada && (!x.gagal || x.luarKantor))) return simpan("Terkirim sesudah absen sebelumnya terkirim.");
        if (!luring) try { simpanAntre(l); } catch { /* penyimpanan penuh: tetap dikirim langsung */ }
        setJalan(l.id);
        const r = await kirimLangsung(l, luring).finally(() => setJalan(""));
        if ("jadi" in r) { buangAntre(l.id); setKabar({ tone: "pos", teks: `${ini} tercatat pukul ${jam(r.jadi.pada)} WITA. ${r.jadi.lokasi}.` }); onJadi(); }
        else if ("nanti" in r) return simpan(r.nanti || "Terkirim sendiri saat ada sinyal dan halaman ini terbuka.", r.nanti || undefined);
        else if (r.luarKantor) { simpanAntre({ ...l, gagal: r.tolak, luarKantor: true }); setDi({ l, jenis: "kegiatan", teks: r.tolak, luring }); return; }
        else { if (luring) simpanAntre({ ...l, gagal: r.tolak }); else buangAntre(l.id); setKabar({ tone: "neg", teks: r.tolak }); }
        setDi(null);
    }
    async function tekan(arah: "masuk" | "pulang") {
        setSibuk(arah); setKabar(null); setDi(null);
        const pada = new Date().toISOString(), t = await ambilLokasiKunjungan(), l = { id: uuid(), oleh: akun, arah, pada, lat: null, lng: null, akurasi: null, kegiatan: "", catatan: "" };
        try { if ("galat" in t) setDi({ l, jenis: "lokasi", teks: PESAN_GPS_KUNJUNGAN[t.galat], luring: false }); else await kirim({ ...l, lat: t.coords.lat, lng: t.coords.lng, akurasi: t.coords.accuracy }, false); } catch (e) { setKabar({ tone: "neg", teks: pesan(e) }); }
        setSibuk("");
    }
    return (
        <Section title={`Absen ${hariTanggal(hariIni)}`} subtitle={hari ? hari.jadwal === "Libur" ? "Bukan hari kerja menurut jadwal Anda" : hari.jadwal === "Jadwal belum ditetapkan" ? "Jam kerja Anda belum ditetapkan HRD" : `Jam kerja ${hari.jadwal.replaceAll(":", ".")} WITA` : undefined}>
            <div className="fi-sect-in" style={{ gap: 12 }}>
                {kabar && <MessageStrip tone={kabar.tone} onClose={() => setKabar(null)}>{kabar.teks}</MessageStrip>}
                {catatan.length > 0 && <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{catatan.map((c, i) => <li key={i}>{c.arah === "masuk" ? "Masuk" : "Pulang"} pukul <b className="fi-tnum">{jam(c.pada)}</b> WITA. {c.sumber === "petugas" ? `Dibetulkan ${c.oleh}: ${c.catatan}` : [c.lokasi, c.kegiatan, ketSusulan(c)].filter(Boolean).join(", ")}</li>)}</ul>}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, maxWidth: 420 }}>
                    <Button variant={masuk ? "secondary" : "primary"} busy={sibuk === "masuk"} disabled={masuk || sibuk !== ""} disabledReason={masuk ? menunggu ? "Absen masuk Anda menunggu pilihan kegiatan" : "Anda sudah absen masuk hari ini" : undefined} onClick={() => void tekan("masuk")}>Absen masuk</Button>
                    <Button variant={masuk && !pulang ? "primary" : "secondary"} busy={sibuk === "pulang"} disabled={sibuk !== ""} onClick={() => void tekan("pulang")}>Absen pulang</Button>
                </div>
                <p className="fi-small fi-muted" style={{ margin: 0 }} role="status">{sibuk ? "Membaca lokasi. Tunggu sebentar." : "Lokasi hanya dibaca saat tombol ditekan. Bila ada yang keliru, sampaikan ke petugas kehadiran."}</p>
                {antrean.filter((l) => l.id !== jalan).map((l) => (
                    <MessageStrip key={l.id} tone={l.gagal ? "warn" : "info"} title={`Absen ${l.arah} ${waktuWita(l.pada)} WITA ${l.gagal ? "belum diterima." : antrean.some((x) => x.luarKantor && x.pada < l.pada) ? "menunggu absen sebelumnya." : l.tunggu ? "belum terkirim." : "menunggu sinyal."}`}>{l.gagal ?? l.tunggu} {l.gagal && <span className="fi-btnrow fi-btnrow--teks">{l.luarKantor && <Button onClick={() => setDi({ l, jenis: "kegiatan", teks: l.gagal!, luring: true })}>Pilih kegiatan</Button>}<Button variant="tertiary" onClick={() => setDi({ l, jenis: "buang", teks: "", luring: true })}>Buang</Button></span>}</MessageStrip>))}
            </div>
            <ConfirmDialog open={di?.jenis === "lokasi"} onClose={() => setDi(null)} title="Absen tanpa lokasi?" description={`${di?.teks ?? ""} Absen tanpa lokasi tetap tercatat, dan petugas kehadiran akan menanyakannya.`} cancelLabel="Kembali" confirmLabel="Absen tanpa lokasi" onConfirm={async () => { if (di) await kirim(di.l, false); }}><span className="fi-btnrow fi-btnrow--teks"><Button onClick={() => { if (di) void tekan(di.l.arah); }}>Coba lagi</Button></span></ConfirmDialog>
            {di?.jenis === "kegiatan" && <Kegiatan key={di.l.id} di={di} onTutup={() => setDi(null)} onKirim={(kegiatan, isi) => kirim({ ...di.l, kegiatan, catatan: isi }, di.luring)} />}
            <ConfirmDialog open={di?.jenis === "buang"} onClose={() => setDi(null)} title="Buang absen ini?" description={di ? `Absen ${di.l.arah} ${waktuWita(di.l.pada)} WITA dihapus dari ponsel dan tidak dikirim. Sampaikan ke petugas kehadiran bila Anda memang bekerja.` : ""} cancelLabel="Kembali" tone="negative" confirmLabel="Buang absen" onConfirm={() => { if (di) buangAntre(di.l.id); setDi(null); }} />
        </Section>
    );
}
function Kegiatan({ di, onTutup, onKirim }: { di: Dialog; onTutup: () => void; onKirim: (kegiatan: string, catatan: string) => Promise<void> }) {
    const [kegiatan, setKegiatan] = useState(""), [catatan, setCatatan] = useState("");
    return <ConfirmDialog open onClose={onTutup} title={`Absen ${di.l.arah} di luar kantor`} description="Titik Anda berada di luar kantor yang terdaftar." cancelLabel="Kembali" confirmLabel={`Absen ${di.l.arah}`} confirmDisabled={kegiatan ? undefined : "Pilih kegiatannya"} onConfirm={() => onKirim(kegiatan, catatan)}><Pilih label="Kegiatan" isi={KEGIATAN.map((k) => [k, k] as const)} nilai={kegiatan} onUbah={setKegiatan} /><IsianPanjang label="Catatan" maks={300} nilai={catatan} onUbah={setCatatan} /></ConfirmDialog>;
}
