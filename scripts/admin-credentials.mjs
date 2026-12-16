import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { readFile, rename, writeFile } from "node:fs/promises";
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
  const credentials = `ADMIN_USERNAME=${username}\nADMIN_PASSWORD_HASH=${await bcrypt.hash(password, 12)}\n`;
  if (process.argv[2] === "--install") {
    if (process.getuid?.() !== 0) throw new Error("Для сохранения настроек нужны права root.");
    const configPath = "/etc/soft-windows/server.env";
    const config = await readFile(configPath, "utf8");
    const updated = config.split("\n").filter(line => !/^ADMIN_(USERNAME|PASSWORD_HASH)=/.test(line)).join("\n");
    const temporary = `${configPath}.${process.pid}.tmp`;
    await writeFile(temporary, `${updated.trimEnd()}\n${credentials}`, { mode: 0o600, flag: "wx" });
    await rename(temporary, configPath);
    console.log("Логин и пароль админки сохранены.");
  } else {
    console.log(credentials.trimEnd());
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  prompt.close();
}
