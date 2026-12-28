import nodemailer from "nodemailer";
import dotenv from "dotenv";
dotenv.config();

export function isEmailConfigured() {
  return ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "EMAIL_TO"].every((name) => process.env[name]?.trim());
}

export async function sendDigestEmail(htmlContent, subject = "GitHub digest") {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || "587", 10),
    secure: process.env.SMTP_PORT === "465",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const info = await transporter.sendMail({
    from: process.env.EMAIL_FROM || process.env.SMTP_USER,
    to: process.env.EMAIL_TO,
    subject,
    html: htmlContent,
  });

  console.log(`✉️  Digest sent: ${info.messageId}`);
  return info;
}
