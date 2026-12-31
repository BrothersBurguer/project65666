import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";

const IRONPAY_BASE = "https://api.ironpayapp.com.br/api/public/v1";
const API_TOKEN =
  process.env.IRONPAY_API_TOKEN ||
  "6cVgoSQ2CzNJcVnuNDpfZBC3O7gDhuYOLLDTVSSESWyRN6dHNboRXhDBMv9R";

let cachedOfferHash = process.env.IRONPAY_OFFER_HASH || "";
let cachedProductHash = process.env.IRONPAY_PRODUCT_HASH || "";

async function resolveHashes(): Promise<{
  productHash: string;
  offerHash: string;
}> {
  if (cachedProductHash && cachedOfferHash) {
    return { productHash: cachedProductHash, offerHash: cachedOfferHash };
  }

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  // 1. Try listing existing products in the IronPay account
  try {
    const prodRes = await fetch(
      `${IRONPAY_BASE}/products?api_token=${encodeURIComponent(API_TOKEN)}`,
      { method: "GET", headers, cache: "no-store" }
    );

    if (prodRes.ok) {
      const prodData = await prodRes.json();
      const list = Array.isArray(prodData)
        ? prodData
        : Array.isArray(prodData?.data)
        ? prodData.data
        : Array.isArray(prodData?.products)
        ? prodData.products
        : [];

      for (const p of list) {
        const pHash = p?.hash || p?.product_hash || "";
        const offers = Array.isArray(p?.offers) ? p.offers : [];
        const oHash =
          p?.offer_hash ||
          offers[0]?.hash ||
          offers[0]?.offer_hash ||
          "";

        if (pHash && oHash) {
          cachedProductHash = pHash;
          cachedOfferHash = oHash;
          return { productHash: pHash, offerHash: oHash };
        }

        // If product exists without nested offers, try fetching its offers endpoint
        if (pHash && !oHash) {
          try {
            const offRes = await fetch(
              `${IRONPAY_BASE}/products/${encodeURIComponent(
                pHash
              )}/offers?api_token=${encodeURIComponent(API_TOKEN)}`,
              { method: "GET", headers, cache: "no-store" }
            );
            if (offRes.ok) {
              const offData = await offRes.json();
              const offList = Array.isArray(offData)
                ? offData
                : Array.isArray(offData?.data)
                ? offData.data
                : [];
              const foundOffer =
                offList[0]?.hash || offList[0]?.offer_hash || "";
              if (foundOffer) {
                cachedProductHash = pHash;
                cachedOfferHash = foundOffer;
                return { productHash: pHash, offerHash: foundOffer };
              }
            }
          } catch {
            // ignore offer list error
          }
          cachedProductHash = pHash;
        }
      }
    }
  } catch (err) {
    console.warn("IronPay list products warning:", err);
  }

  // 2. If no product/offer found, try auto-creating a default product & offer via API
  try {
    if (!cachedProductHash) {
      const createProdRes = await fetch(
        `${IRONPAY_BASE}/products?api_token=${encodeURIComponent(API_TOKEN)}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            title: "Pedido Delivery",
            cover: "https://via.placeholder.com/300",
            sale_page: "https://meusite.com",
            payment_type: 1,
            product_type: "fisico",
            delivery_type: 1,
            id_category: 1,
            amount: 1000,
          }),
        }
      );
      if (createProdRes.ok) {
        const created = await createProdRes.json();
        const obj = created?.data || created;
        cachedProductHash = obj?.hash || obj?.product_hash || "";
        const offers = Array.isArray(obj?.offers) ? obj.offers : [];
        cachedOfferHash =
          obj?.offer_hash || offers[0]?.hash || offers[0]?.offer_hash || "";
      }
    }
  } catch (err) {
    console.warn("IronPay auto-create product warning:", err);
  }

  return {
    productHash: cachedProductHash || "pedido_delivery",
    offerHash: cachedOfferHash || cachedProductHash || "oferta_delivery",
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      amount,
      name,
      email,
      phone,
      cpf,
      street,
      number,
      complement,
      neighborhood,
      city,
      state,
      zipCode,
    } = body;

    if (!amount || Number(amount) <= 0) {
      return NextResponse.json(
        { error: "Campo obrigatório: amount" },
        { status: 400 }
      );
    }

    // IronPay works in cents (integer)
    const amountInCents = Math.round(Number(amount) * 100);

    const cleanCpf = (cpf || "").replace(/\D/g, "");
    const cleanPhone = (phone || "").replace(/\D/g, "") || "11999999999";
    const cleanZip = (zipCode || "").replace(/\D/g, "") || "01001000";
    const validEmail =
      email && typeof email === "string" && email.includes("@")
        ? email.trim()
        : `cliente.${cleanCpf || Date.now()}@pedido.com`;

    const { productHash, offerHash } = await resolveHashes();

    const payload = {
      amount: amountInCents,
      offer_hash: offerHash,
      payment_method: "pix",
      customer: {
        name: (name || "Cliente").trim(),
        email: validEmail,
        phone_number: cleanPhone,
        document: cleanCpf,
        street_name: (street || "Rua Principal").trim(),
        number: (number || "SN").trim(),
        complement: (complement || "").trim(),
        neighborhood: (neighborhood || "Centro").trim(),
        city: (city || "São Paulo").trim(),
        state: (state || "SP").trim().toUpperCase().slice(0, 2) || "SP",
        zip_code: cleanZip,
      },
      cart: [
        {
          product_hash: productHash,
          title: "Pedido Delivery",
          cover: null,
          price: amountInCents,
          quantity: 1,
          operation_type: 1,
          tangible: true,
        },
      ],
      installments: 1,
      expire_in_days: 1,
      transaction_origin: "api",
    };

    console.log("IronPay payload:", JSON.stringify(payload));

    const response = await fetch(
      `${IRONPAY_BASE}/transactions?api_token=${encodeURIComponent(API_TOKEN)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("IronPay error:", JSON.stringify(data, null, 2));
      const validationErrors =
        data?.errors && typeof data.errors === "object"
          ? Object.values(data.errors).flat().join(" | ")
          : "";
      return NextResponse.json(
        {
          error:
            validationErrors ||
            data?.message ||
            data?.error ||
            "Erro ao gerar cobrança PIX na IronPay",
        },
        { status: response.status }
      );
    }

    console.log("IronPay success:", JSON.stringify(data, null, 2));

    // Handle possible response shapes from IronPay (root or nested under data)
    const tx = data?.data || data;
    const pixObj = tx?.pix || data?.pix || {};

    const pixCode: string =
      pixObj?.pix_qr_code ||
      pixObj?.qr_code ||
      pixObj?.pix_code ||
      pixObj?.code ||
      pixObj?.qrcode ||
      pixObj?.emv ||
      tx?.pix_qr_code ||
      tx?.pix_code ||
      tx?.qr_code ||
      "";

    let qrCodeDataUrl: string =
      pixObj?.qr_code_base64 ||
      pixObj?.pix_url ||
      pixObj?.qr_code_url ||
      pixObj?.qrcode_base64 ||
      pixObj?.image ||
      tx?.qr_code_base64 ||
      "";

    // Always prefer rendering clean QR image from the EMV Copia-e-Cola string when available
    if (pixCode && (!qrCodeDataUrl || !qrCodeDataUrl.startsWith("http"))) {
      try {
        qrCodeDataUrl = await QRCode.toDataURL(pixCode, {
          width: 300,
          margin: 1,
        });
      } catch (qrErr) {
        console.error("QRCode generation fallback error:", qrErr);
      }
    }

    const txHash: string =
      tx?.hash ||
      tx?.transaction_hash ||
      tx?.id ||
      data?.hash ||
      data?.transaction_hash ||
      data?.id ||
      "";

    return NextResponse.json({
      copiaecola: pixCode,
      qrcode_base64: qrCodeDataUrl,
      qrcode: qrCodeDataUrl,
      txid: String(txHash),
      status: tx?.payment_status || tx?.status || "waiting_payment",
    });
  } catch (error) {
    console.error("PIX create error:", error);
    return NextResponse.json(
      { error: "Erro interno ao processar pagamento" },
      { status: 500 }
    );
  }
}
