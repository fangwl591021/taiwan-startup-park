import {pbkdf2Sync,timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';
export function passwordHash(password,salt){
 // Workers caps each PBKDF2 invocation at 100,000 iterations.
 // Feed each result into the next stage so every check requires all six.
 let key=password;
 for(let stage=0;stage<6;stage++){
  key=pbkdf2Sync(key,salt,100000,32,'sha256');
 }
 return key.toString('hex');
}
export function passwordCheck(password,salt,verifier){
 const stored=Buffer.from(verifier,'hex');
 const computed=Buffer.from(passwordHash(password,salt),'hex');
 return stored.length===computed.length&&timingSafeEqual(stored,computed);
}
