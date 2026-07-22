import Image from "next/image";
import { Suspense } from "react";
import { getBrand } from "@/lib/brand";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  const brand = await getBrand();
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#1e3a5f] to-[#0f2540]">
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
          <h1 className="text-xl font-bold text-[#1e3a5f]">{brand.appName}</h1>
          {brand.appOwner && <p className="text-sm text-gray-500">{brand.appOwner}</p>}
        </div>
        <Suspense fallback={<div className="text-center text-gray-500">Loading...</div>}>
          <LoginForm />
        </Suspense>
      </div>
    </div>
  );
}
