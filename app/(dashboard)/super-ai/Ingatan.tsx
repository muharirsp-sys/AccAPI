/*
 * Tujuan: Pengaturan dan ingatan SuPer AI milik akun ini (owner Q16, Q17, Q20, Q865, Q887): cara membantu, keaktifan, belajar kebiasaan, dan hapus satu per satu atau semuanya.
 * Caller: ./SuperAi.tsx. Dependensi: /api/super-ai, /api/super-ai/ingatan. Main Functions: Ingatan (default). Side Effects: HTTP; salinan keaktifan di localStorage.
 */
"use client";

import { useState } from "react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton } from "@/components/fiori/core";
import { ConfirmDialog, useLoad } from "@/components/fiori/interactive";
import { muatPembuka } from "@/components/super-ai/Percakapan";
import { kunciKeaktifan } from "@/components/super-ai/buka";
import { kirimAi } from "@/components/super-ai/kirim";
import { HOME_ITEM, WORKSPACE_GROUPS } from "@/config/workspace-navigation";
import { BELAJAR, KEAKTIFAN, MODE, cariKeahlian, type Keaktifan, type Mode } from "@/lib/super-ai/aturan";
import { waktuWita } from "@/lib/tampil";

const NAMA = new Map([HOME_ITEM, ...WORKSPACE_GROUPS.flatMap((g) => g.items)].map((m) => [m.href, m.name])), UL = { listStyle: "none", padding: 0, margin: 0 } as const;
type Hapus = { url: string; judul: string; akibat: string };
export default function Ingatan({ userId }: { userId: string }) {
    const [load, ulang] = useLoad(muatPembuka), [sibuk, setSibuk] = useState(false), [kabar, setKabar] = useState(""), [galat, setGalat] = useState(""), [hapus, setHapus] = useState<Hapus | null>(null), d = load.data;
    if (!d) return load.status === "galat" ? <ErrorState title="Ingatan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat ingatan" />;
    const p = d.preferensi, awal = Object.entries(p.awal);
    const simpan = async (kunci: string, nilai: string, teks: string) => {
        setSibuk(true); setGalat("");
        try { await kirimAi("/api/super-ai/ingatan", { kunci, nilai }); if (kunci === "keaktifan") try { localStorage.setItem(kunciKeaktifan(userId), nilai); window.dispatchEvent(new Event("storage")); } catch { /* tandanya mati saja */ } setKabar(teks); ulang(); }
        catch (e) { setGalat(e instanceof Error ? e.message : "Pilihan gagal disimpan."); } finally { setSibuk(false); }
    };
    return (
        <div className="grid gap-3">
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {galat && <MessageStrip tone="neg" onClose={() => setGalat("")}>{galat}</MessageStrip>}
            <Section id="cara" title="Cara membantu" subtitle={`Berlaku untuk akun ini sebagai ${d.peran}`}><div className="fi-sect-in grid gap-3">
                <fieldset className="fi-asisten-pilihan" disabled={sibuk}><legend>Gaya jawaban</legend>{(Object.keys(MODE) as Mode[]).map((m) => <label key={m}><input type="radio" name="mode" checked={p.mode === m} onChange={() => void simpan("mode", m, `Gaya jawaban: ${MODE[m].label}.`)} /><span><b>{MODE[m].label}</b><small>{MODE[m].arti}</small></span></label>)}</fieldset>
                <fieldset className="fi-asisten-pilihan" disabled={sibuk}><legend>Seberapa aktif</legend>{(Object.keys(KEAKTIFAN) as Keaktifan[]).map((k) => <label key={k}><input type="radio" name="keaktifan" checked={p.keaktifan === k} onChange={() => void simpan("keaktifan", k, `Keaktifan: ${KEAKTIFAN[k].label}.`)} /><span><b>{KEAKTIFAN[k].label}</b><small>{KEAKTIFAN[k].arti}</small></span></label>)}</fieldset>
                <fieldset className="fi-asisten-pilihan" disabled={sibuk}><legend>Belajar dari kebiasaan</legend><label><input type="checkbox" checked={p.belajar === "ya"} onChange={(e) => void simpan("belajar", e.target.checked ? "ya" : "tidak", e.target.checked ? "Belajar dari kebiasaan dinyalakan." : "Belajar dari kebiasaan dimatikan.")} />
                    <span><b>Usulkan dari pertanyaan yang sering saya ajukan</b><small>Usulan muncul bila topik yang sama ditanyakan {BELAJAR.kali} kali dalam {BELAJAR.hari} hari di halaman yang sama. Tidak ada yang diingat sebelum Anda setuju.</small></span></label></fieldset>
            </div></Section>
            <Section id="ingatan" title="Yang diingat" subtitle={`${awal.length + p.diabaikan.length} ingatan`} actions={awal.length + p.diabaikan.length > 0 && <Button onClick={() => setHapus({ url: "/api/super-ai/ingatan?preferensi=semua", judul: "Hapus semua ingatan?", akibat: "Gaya jawaban, keaktifan, dan semua ingatan akun ini kembali ke bawaan, di semua peran" })}>Hapus semua…</Button>}>
                {awal.length + p.diabaikan.length === 0 ? <EmptyState title="Belum ada yang diingat" message="Kebiasaan yang Anda setujui akan tampil di sini." /> : <div className="fi-sect-in"><ul className="grid gap-2" style={UL}>
                    {awal.map(([h, k]) => <li key={h} className="fi-asisten-ingat"><span>Di {NAMA.get(h) ?? h}, dahulukan “{cariKeahlian(k)?.nama}”.</span><Button variant="tertiary" aria-label={`Lupakan pilihan di ${NAMA.get(h) ?? h}`} onClick={() => setHapus({ url: `/api/super-ai/ingatan?preferensi=${encodeURIComponent(`awal:${h}`)}`, judul: "Lupakan ini?", akibat: "Contoh pertanyaan di halaman itu kembali ke urutan biasa" })}>Lupakan…</Button></li>)}
                    {p.diabaikan.map((k) => <li key={k} className="fi-asisten-ingat"><span>Usulan untuk {NAMA.get(k.slice(5)) ?? k.slice(5)} tidak ditawarkan lagi.</span><Button variant="tertiary" aria-label={`Boleh ditawarkan lagi untuk ${NAMA.get(k.slice(5)) ?? k.slice(5)}`} onClick={() => setHapus({ url: `/api/super-ai/ingatan?preferensi=${encodeURIComponent(k)}`, judul: "Tawarkan lagi?", akibat: "Usulan untuk halaman itu bisa muncul lagi" })}>Tawarkan lagi…</Button></li>)}
                </ul></div>}
            </Section>
            <Section id="riwayat" title="Riwayat percakapan" subtitle={d.riwayat.length === 50 ? "50 terbaru" : `${d.riwayat.length} percakapan`} actions={d.riwayat.length > 0 && <Button onClick={() => setHapus({ url: "/api/super-ai/ingatan?percakapan=semua", judul: "Hapus semua percakapan?", akibat: "Seluruh riwayat percakapan akun ini terhapus permanen" })}>Hapus semua…</Button>}>
                {d.riwayat.length === 0 ? <EmptyState title="Belum ada percakapan" /> : <div className="fi-sect-in"><ul className="grid gap-2" style={UL}>{d.riwayat.map((r) => <li key={r.id} className="fi-asisten-ingat"><span><a href={`/super-ai?percakapan=${r.id}`}>{r.judul}</a><small className="fi-subtle"> {waktuWita(r.diubahPada)}</small></span>
                    <Button variant="tertiary" aria-label={`Hapus percakapan ${r.judul}`} onClick={() => setHapus({ url: `/api/super-ai/ingatan?percakapan=${r.id}`, judul: "Hapus percakapan ini?", akibat: "Percakapan ini terhapus permanen" })}>Hapus…</Button></li>)}</ul></div>}
                <p className="fi-sect-in fi-small fi-muted">Riwayat hanya bisa dibaca akun ini dan tidak dipakai menilai kerja. Laporan jawaban yang Anda kirim tetap tersimpan di penanggung jawab panduan.</p>
            </Section>
            {hapus && <ConfirmDialog open onClose={() => setHapus(null)} title={hapus.judul} factsAlign="start" facts={[["Akibat", hapus.akibat]]} confirmLabel={hapus.judul.startsWith("Hapus") ? "Hapus" : "Ya"} tone={hapus.judul.startsWith("Hapus") ? "negative" : undefined}
                onConfirm={async () => { await kirimAi(hapus.url, undefined, "DELETE"); if (hapus.url.endsWith("preferensi=semua")) try { localStorage.removeItem(kunciKeaktifan(userId)); window.dispatchEvent(new Event("storage")); } catch { /* tandanya mati saja */ } setHapus(null); setKabar("Sudah dihapus."); ulang(); }} />}
        </div>
    );
}
