"use client";
/*
 * Tujuan: Layar Robot Heinz (mode baca): admin mengisi akun Dome robot, melihat antrean Dome per langkah yang dibaca robot,
 *   dan riwayat putarannya. Robot belum menekan apa pun di Dome (docs/ROBOT_HEINZ_DOME.md).
 * Caller: app/(dashboard)/principal-order/robot-heinz/page.tsx.
 * Dependensi: /api/principal-order/dome/robot, components/fiori.
 * Main Functions: RobotHeinz. Side Effects: POST akun (uji login Dome) dan POST baca (satu putaran pantau).
 */
import { useCallback, useState } from "react";
import { Bot, KeyRound, RefreshCw } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";

type Langkah = { kode: string; judul: string; menunggu?: number | null; contoh?: string; galat?: string };
type Data = {
    akun: { user: string; userServer?: string | null; diperbarui?: string; oleh?: string; sumber: "web" | "env" } | null;
    terakhir: { waktu: string; langkah: Langkah[] } | null;
    riwayat: Array<Record<string, string | number | null>>;
    contoh: string[];
    langkah: Array<{ kode: string; judul: string }>;
};

const jam = (iso?: string) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" }) + " WITA" : "-";

async function muat(): Promise<Load<Data>> {
    try {
        const r = await fetch("/api/principal-order/dome/robot", { cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        return r.ok && j.ok ? { status: "siap", data: j as Data } : { status: "galat", error: j.error || `HTTP ${r.status}` };
    } catch {
        return { status: "galat", error: "Server tidak dapat dihubungi" };
    }
}

export default function RobotHeinz({ bolehUbah }: { bolehUbah: boolean }) {
    const [data, muatUlang] = useLoad(useCallback(muat, []));
    const [user, setUser] = useState("");
    const [pass, setPass] = useState("");
    const [userServer, setUserServer] = useState("");
    const [passServer, setPassServer] = useState("");
    const [sibuk, setSibuk] = useState<"akun" | "baca" | null>(null);
    const [pesan, setPesan] = useState<{ tone: "pos" | "neg"; teks: string } | null>(null);

    const kirim = async (aksi: "akun" | "baca") => {
        setSibuk(aksi);
        setPesan(null);
        try {
            const r = await fetch("/api/principal-order/dome/robot", {
                method: "POST", headers: { "content-type": "application/json" },
                body: JSON.stringify(aksi === "akun" ? { aksi, user, pass, userServer, passServer } : { aksi }),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok || !j.ok) { setPesan({ tone: "neg", teks: j.error || `HTTP ${r.status}` }); return; }
            if (aksi === "akun") { setPass(""); setUser(""); setUserServer(""); setPassServer(""); }
            setPesan({ tone: "pos", teks: aksi === "akun" ? "Login Dome diterima dan disimpan terenkripsi." : "Antrean Dome sudah dibaca ulang." });
            muatUlang();
        } catch {
            setPesan({ tone: "neg", teks: "Server tidak dapat dihubungi" });
        } finally {
            setSibuk(null);
        }
    };

    const d = data.data;
    const terakhir = new Map((d?.terakhir?.langkah ?? []).map((satu) => [satu.kode, satu]));
    const baris: Langkah[] = (d?.langkah ?? []).map((satu) => ({ ...satu, ...terakhir.get(satu.kode) }));
    const jumlahContoh = (kode: string) => (d?.contoh ?? []).filter((nama) => nama.startsWith(`${kode}_`)).length;
    const angka = (satu: Langkah) => satu.galat ? <StatusBadge tone="neg">galat</StatusBadge>
        : satu.menunggu === undefined || satu.menunggu === null ? <span className="fi-subtle">-</span>
        : <span className="fi-tnum">{satu.menunggu}</span>;

    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Jejak halaman"><ol className="fi-crumb"><li><span>Penjualan</span></li><li><span aria-current="page">Robot Heinz</span></li></ol></nav>
                <div className="fi-page-bar">
                    <h1>Robot Heinz</h1>
                    <StatusBadge tone="info">Mode baca</StatusBadge>
                    <span className="fi-spacer" />
                    {bolehUbah && <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={sibuk === "baca"} disabled={sibuk !== null || !d?.akun}
                        onClick={() => void kirim("baca")}>Baca sekarang</Button>}
                </div>
                <p>Robot membuka antrean Dome (kredit sampai despatch) secara terjadwal dan mencatat apa yang menunggu. Mode baca: robot belum menekan apa pun di Dome dan belum mengirim apa pun ke Accurate.</p>
            </header>

            {pesan && <MessageStrip tone={pesan.tone} title={pesan.teks} onClose={() => setPesan(null)} />}
            {data.status === "galat" && <MessageStrip tone="neg" title="Data robot gagal dimuat.">{data.error}</MessageStrip>}

            <Section title="Akun Dome robot" subtitle="dipakai robot untuk masuk ke Dome; password disimpan terenkripsi dan tidak pernah ditampilkan">
                <div className="fi-sect-in">
                    <KeyValues items={d?.akun ? [
                        ["User", <b key="u">{d.akun.user}</b>],
                        ["Pintu server", d.akun.userServer ? <b key="s">{d.akun.userServer}</b> : "sama dengan user Dome"],
                        ["Disimpan", d.akun.sumber === "web" ? `${jam(d.akun.diperbarui)}${d.akun.oleh ? ` oleh ${d.akun.oleh}` : ""}` : "dari pengaturan server"],
                    ] : [["User", <span key="u" className="fi-subtle">belum diisi</span>]]} />
                    {bolehUbah && (
                        <form className="fi-kcards" style={{ marginTop: 12, alignItems: "end" }} onSubmit={(e) => { e.preventDefault(); void kirim("akun"); }}>
                            <FormField label="User Dome" required help="Login di halaman Dome (Username). Pakai akun khusus robot, bukan akun admin yang sedang dipakai.">
                                {(a) => <input {...a} className="fi-input" autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} />}
                            </FormField>
                            <FormField label="Password Dome" required help="Diuji ke Dome dulu; hanya login yang diterima Dome yang disimpan.">
                                {(a) => <input {...a} className="fi-input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />}
                            </FormField>
                            <FormField label="User pintu server" help="Kotak login yang muncul dari peramban sebelum halaman Dome. Kosongkan bila sama dengan login Dome.">
                                {(a) => <input {...a} className="fi-input" autoComplete="off" value={userServer} onChange={(e) => setUserServer(e.target.value)} />}
                            </FormField>
                            <FormField label="Password pintu server" help="Kosongkan bila sama dengan password Dome.">
                                {(a) => <input {...a} className="fi-input" type="password" autoComplete="new-password" value={passServer} onChange={(e) => setPassServer(e.target.value)} />}
                            </FormField>
                            <Button type="submit" variant="primary" icon={<KeyRound className="fi-icon" aria-hidden />} busy={sibuk === "akun"}
                                disabled={sibuk !== null || !user.trim() || !pass}>Simpan &amp; uji login</Button>
                        </form>
                    )}
                </div>
            </Section>

            <ResponsiveTable<Langkah>
                title={d?.terakhir ? `Antrean Dome · dibaca ${jam(d.terakhir.waktu)}` : "Antrean Dome"}
                status={data.status} error={data.error} onRetry={muatUlang}
                columns={[
                    { key: "judul", header: "Langkah", cell: (r) => r.judul },
                    { key: "menunggu", header: "Menunggu", align: "end", cell: angka },
                    { key: "contoh", header: "Halaman contoh", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{jumlahContoh(r.kode)} / 3</span> },
                    { key: "galat", header: "Catatan", secondary: true, cell: (r) => <span className="fi-small">{r.galat ?? ""}</span> },
                ]}
                rows={baris} rowKey={(r) => r.kode}
                mobileItem={(r) => <ListItem doc={r.judul} meta={r.galat ?? `${jumlahContoh(r.kode)}/3 halaman contoh`} amount={angka(r)} />}
                empty={{ title: "Belum pernah dibaca", message: d?.akun ? "Tekan Baca sekarang, atau tunggu putaran terjadwal." : "Isi akun Dome robot dulu." }}
            />

            <Section title="Riwayat putaran" subtitle="30 putaran terakhir; angka = jumlah menunggu per langkah">
                <div className="fi-sect-in">
                    {d?.riwayat.length ? (
                        <ul className="fi-small" style={{ display: "grid", gap: 4 }}>
                            {d.riwayat.map((r) => (
                                <li key={String(r.waktu)}><span className="fi-tnum">{jam(String(r.waktu))}</span> · {(d.langkah).map((l) => `${l.judul} ${r[l.kode] ?? "galat"}`).join(" · ")}</li>
                            ))}
                        </ul>
                    ) : <p className="fi-small fi-subtle"><Bot className="fi-icon" aria-hidden style={{ display: "inline", verticalAlign: "-3px" }} /> Belum ada putaran.</p>}
                </div>
            </Section>
        </div>
    );
}
