import React from "react";

// Verificación de correo del registro SmartNFC Pet. Con existingAccount no hay enlace de registro: se avisa que
// el correo ya tiene cuenta (respuesta neutral en pantalla; el aviso llega solo al dueño del buzón).
interface PetSignupEmailProps {
  name: string;
  confirmUrl?: string;
  existingAccount?: boolean;
  expiresInMinutes?: number;
}

export default function PetSignupEmail({ name, confirmUrl, existingAccount = false, expiresInMinutes = 30 }: PetSignupEmailProps) {
  return (
    <div style={{ fontFamily: "sans-serif", color: "#1c1917", padding: "20px", maxWidth: "600px", margin: "0 auto", border: "1px solid #e7e5e4", borderRadius: "12px" }}>
      <h2 style={{ color: "#b45309", margin: "0 0 16px 0", textAlign: "center" }}>SmartNFC Pet</h2>
      <p style={{ fontSize: "14px", lineHeight: "1.5" }}>Hola {name},</p>
      {existingAccount ? <>
        <p style={{ fontSize: "14px", lineHeight: "1.5" }}>
          Alguien intentó crear una cuenta SmartNFC Pet con este correo, pero ya existe una cuenta asociada. Si fuiste tú,
          inicia sesión y activa la chapita desde tu panel. Si olvidaste tu contraseña, usa la opción de recuperación.
        </p>
        <p style={{ fontSize: "12px", color: "#78716c" }}>Si no fuiste tú, puedes ignorar este mensaje: no se realizó ningún cambio.</p>
      </> : <>
        <p style={{ fontSize: "14px", lineHeight: "1.5" }}>Confirma tu correo para crear tu cuenta y activar la chapita de tu mascota.</p>
        <div style={{ textAlign: "center", margin: "25px 0" }}>
          <a href={confirmUrl} style={{ background: "#d97706", color: "#ffffff", padding: "12px 24px", textDecoration: "none", borderRadius: "999px", fontWeight: "bold", display: "inline-block" }}>
            Confirmar correo
          </a>
        </div>
        <p style={{ fontSize: "12px", color: "#78716c" }}>
          El enlace vence en {expiresInMinutes} minutos y solo puede usarse una vez. Si no solicitaste esta cuenta, ignora este correo.
        </p>
      </>}
    </div>
  );
}
