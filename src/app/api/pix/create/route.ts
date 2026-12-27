import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";

const SIGILOPAY_BASE = "https://app.sigilopay.com.br/api/v1";
const PUBLIC_KEY =
  process.env.SIGILOPAY_PUBLIC_KEY || "sergiojuninho2003_07jaochmmm5daeq4";
const SECRET_KEY =
  process.env.SIGILOPAY_SECRET_KEY ||
  "3wyp0u2g3va30u3pqr8j68ks4jbm7bidfk71sztns6r2gyfyf7lmp081gu3epmxx";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { amount, name, email, phone, cpf } = body;

    if (!amount || Number(amount) <= 0) {
      return NextResponse.json(
        { error: "Campo obrigatório: amount" },
        { status: 400 }
      );
    }

    const numericAmount = Number(Number(amount).toFixed(2));
    const identifier = `order_${Date.now()}_${Math.random()
      .toString(36)
      .substring(2, 8)}`;

    const cleanCpf = (cpf || "").replace(/\D/g, "");
    const cleanPhone = (phone || "").replace(/\D/g, "");
    const validEmail =
      email && typeof email === "string" && email.includes("@")
        ? email.trim()
        : `cliente.${cleanCpf || Date.now()}@pedido.com`;

    const payload: Record<string, unknown> = {
      identifier,
      amount: numericAmount,
      client: {
        name: (name || "Cliente").trim(),
        email: validEmail,
        phone: cleanPhone || "11999999999",
        ...(cleanCpf ? { document: cleanCpf } : {}),
      },
      products: [
        {
          id: "pedido_loja",
          name: "Pedido Delivery",
          quantity: 1,
          price: numericAmount,
          physical: true,
        },
      ],
    };

    console.log("SigiloPay payload:", JSON.stringify(payload));

    const response = await fetch(`${SIGILOPAY_BASE}/gateway/pix/receive`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-public-key": PUBLIC_KEY,
        "x-secret-key": SECRET_KEY,
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (!response.ok || data?.status === "FAILED" || data?.status === "REJECTED") {
      console.error("SigiloPay error:", JSON.stringify(data, null, 2));
      const detailMsg = Array.isArray(data?.details)
        ? data.details
            .map(
              (d: { path?: string; error?: { message?: string } }) =>
                `${d?.path || "campo"}: ${d?.error?.message || "inválido"}`
            )
            .join(", ")
        : "";
      return NextResponse.json(
        {
          error:
            data?.errorDescription ||
            (detailMsg ? `${data?.message} (${detailMsg})` : data?.message) ||
            "Erro ao gerar cobrança PIX",
        },
        { status: response.ok ? 400 : response.status }
      );
    }

    console.log("SigiloPay success:", JSON.stringify(data, null, 2));

    const pixCode: string = data?.pix?.code || "";
    let qrCodeDataUrl: string = "";

    if (pixCode) {
      try {
        qrCodeDataUrl = await QRCode.toDataURL(pixCode, {
          width: 300,
          margin: 1,
        });
      } catch (qrErr) {
        console.error("QRCode generation fallback error:", qrErr);
        qrCodeDataUrl = data?.pix?.base64 || data?.pix?.image || "";
      }
    } else {
      qrCodeDataUrl = data?.pix?.base64 || data?.pix?.image || "";
    }

    return NextResponse.json({
      copiaecola: pixCode,
      qrcode_base64: qrCodeDataUrl,
      qrcode: data?.pix?.image || qrCodeDataUrl,
      txid: data?.transactionId || data?.id || "",
      identifier,
      status: data?.transactionStatus || data?.status || "PENDING",
    });
  } catch (error) {
    console.error("PIX create error:", error);
    return NextResponse.json(
      { error: "Erro interno ao processar pagamento" },
      { status: 500 }
    );
  }
}
