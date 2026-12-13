// Recovery tool:  docker exec -it trinity trinity <command> [username]
import { db } from './db.ts';
import { hashPassword, tempPassword } from './util.ts';
import { getUserByName } from './auth/users.ts';
import { log } from './log.ts';

const [cmd, name] = process.argv.slice(2);
const need = () => getUserByName(name ?? '') ?? (console.error(`No such user: ${name}`), process.exit(1));

switch (cmd) {
  case 'list-users':
    console.table(db.prepare('SELECT id, username, role, disabled, (totp_secret IS NOT NULL) totp FROM users').all());
    break;
  case 'reset-password': {
    const u = need();
    const pw = tempPassword();
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, disabled = 0 WHERE id = ?').run(await hashPassword(pw), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    log.banner('TRINITY  -  PASSWORD RESET', [`username : ${u.username}`, `password : ${pw}`, '', 'Temporary: it must be changed at the next sign-in.']);
    break;
  }
  case 'reset-mfa': {
    const u = need();
    db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(u.id);
    db.prepare('DELETE FROM passkeys WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(`Two-factor removed for ${u.username}. They will be asked to enrol again at next sign-in.`);
    break;
  }
  default:
    console.log('Usage: trinity <list-users | reset-password <user> | reset-mfa <user>>');
}
