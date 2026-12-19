import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tipo de cambio de equilibrio de Argentina a fin de 2027",
  description:
    "Enfoque monetario del curso de Entorno Economico (UdeSA): tipo de cambio de equilibrio a diciembre de 2027, traido a valor de hoy por paridad descubierta de tasas y comparado con las cotizaciones del dia.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es-AR">
      <body>{children}</body>
    </html>
  );
}
