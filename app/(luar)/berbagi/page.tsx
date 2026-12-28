/*
 * Tujuan: Halaman penerima dokumen dari luar perusahaan (owner Q743), tanpa akun. Kuncinya ada di belakang tanda # alamatnya, jadi tidak pernah terkirim ke server lewat alamat dan tidak tercatat di log.
 * Caller: tautan yang dibagikan dari /dokumen. Dependensi: FioriScope, ./Berbagi (klien). Main Functions: BerbagiPage. Side Effects: tidak ada; tidak membaca sesi. Sentry dimatikan di halaman ini (instrumentation-client.ts).
 */
import type { Metadata } from "next";
import { FioriScope } from "@/components/fiori/Scope";
import Berbagi from "./Berbagi";

export const metadata: Metadata = { title: "Dokumen dari CV. Surya Perkasa", description: "Dokumen yang dibagikan CV. Surya Perkasa kepada penerimanya.", robots: { index: false, follow: false }, referrer: "no-referrer", manifest: null };
export default function BerbagiPage() {
    return (
        <FioriScope>
            <main className="grid gap-4" style={{ maxWidth: 860, margin: "0 auto", padding: "24px 16px 48px", minHeight: "100dvh", alignContent: "start" }}>
                <span className="fi-logo" role="img" aria-label="CV. Surya Perkasa" />
                <Berbagi />
            </main>
        </FioriScope>
    );
}
