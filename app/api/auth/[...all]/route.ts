import { ukurJks } from "@/lib/form-kontrol/pantau";
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

import { loginBersama } from "@/lib/batas-login";

const handler = toNextJsHandler(auth);
export const GET = handler.GET;
export async function POST(req: Request) {
    return ukurJks("login", req, proses);
}

async function proses(request: Request) {
    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    return path.endsWith("/sign-in/email") ? loginBersama(request, () => handler.POST(request)) : handler.POST(request);
}
