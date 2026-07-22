import Image from "next/image";
import { Suspense } from "react";
import { getBrand } from "@/lib/brand";
import { ForgotForm } from "./forgot-form";

export default async function ForgotPage() {
  const brand = await getBrand();
  return (
    <div className="min-h-screen flex items-center justify-center bg-linear-to-br from-[#1e3a5f] to-[#0f2540]">
      <div className="w-full max-w-sm mx-4 sm:mx-0 p-6 sm:p-8 bg-white rounded-xl shadow-2xl">
        <div className="flex flex-col items-center mb-6">
          <Image
            src={brand.chromeLogoSrc}
            alt={brand.appOwner ?? brand.appName}
            width={80}
            height={80}
            className="rounded-full mb-4"
            priority
          />
          <h1 className="text-xl font-bold text-[#1e3a5f]">Forgot password?</h1>
          <p className="text-sm text-gray-500">We&apos;ll email you a reset link</p>
        </div>

        <Suspense>
          <ForgotForm />
        </Suspense>
      </div>
    </div>
  );
}
