import { NextRequest, NextResponse } from "next/server";

const IRONPAY_BASE = "https://api.ironpayapp.com.br/api/public/v1";
const API_TOKEN =
  process.env.IRONPAY_API_TOKEN ||
  "6cVgoSQ2CzNJcVnuNDpfZBC3O7gDhuYOLLDTVSSESWyRN6dHNboRXhDBMv9R";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const txid = searchParams.get("txid") || searchParams.get("hash");

    if (!txid) {
      return NextResponse.json(
        { error: "txid é obrigatório" },
        { status: 400 }
      );
    }

    const response = await fetch(
      `${IRONPAY_BASE}/transactions/${encodeURIComponent(
        txid
      )}?api_token=${encodeURIComponent(API_TOKEN)}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
        cache: "no-store",
      }
    );

    const data = await response.json();
    console.log(
      `IronPay status [${txid}]:`,
      response.status,
      JSON.stringify(data)
    );

    if (response.ok) {
      const tx = data?.data || data;
      const rawStatus: string =
        tx?.payment_status || tx?.status || "waiting_payment";

      return NextResponse.json({
        status: rawStatus,
        paid_at: tx?.paid_at || null,
      });
    }

    return NextResponse.json({ status: "waiting_payment" });
  } catch (error) {
    console.error("PIX status error:", error);
    return NextResponse.json(
      { error: "Erro interno ao consultar pagamento" },
      { status: 500 }
    );
  }
}
