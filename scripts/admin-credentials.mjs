import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import bcrypt from "bcryptjs";

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  throw new Error("Запустите команду в интерактивном терминале.");
}
let hidden = false;
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const prompt = createInterface({ input: process.stdin, output, terminal: true });
async function passwordPrompt(label) {
  process.stdout.write(label);
  hidden = true;
  try { return await prompt.question(""); }
  finally { hidden = false; process.stdout.write("\n"); }
}
try {
  const username = (await prompt.question("Логин: ")).trim();
  if (!/^[\p{L}\p{N}_.@-]{3,48}$/u.test(username)) throw new Error("Введите логин длиной 3–48 символов без пробелов.");
  const password = await passwordPrompt("Пароль (скрыт): ");
  if (password.length < 14 || Buffer.byteLength(password) > 72) throw new Error("Пароль должен содержать минимум 14 символов и занимать до 72 байт.");
  if (password !== await passwordPrompt("Повторите пароль: ")) throw new Error("Пароли не совпадают.");
  console.log(`ADMIN_USERNAME=${username}\nADMIN_PASSWORD_HASH=${await bcrypt.hash(password, 12)}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  prompt.close();
}
