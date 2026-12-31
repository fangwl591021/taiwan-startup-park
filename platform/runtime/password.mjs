import {pbkdf2Sync,timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
export function passwordHash(password,salt){
 return pbkdf2Sync(password,salt,600000,32,'sha256').toString('hex');
}
export function passwordCheck(password,salt,verifier){
 const stored=Buffer.from(verifier,'hex');
 const computed=Buffer.from(passwordHash(password,salt),'hex');
 return stored.length===computed.length&&timingSafeEqual(stored,computed);
}
