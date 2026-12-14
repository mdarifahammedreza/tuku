import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  const bot = process.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, "");
  return <LoginForm bot={bot && /^\w{5,32}$/.test(bot) ? bot : undefined} />;
}
