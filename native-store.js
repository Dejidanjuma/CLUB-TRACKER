'use strict';
class NativeStore {
  constructor(db){
    this.db=db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS club_native_cursor (
        monitor_key TEXT PRIMARY KEY, next_block INTEGER NOT NULL, previous_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS club_native_history (
        monitor_key TEXT NOT NULL, slot INTEGER NOT NULL, number INTEGER NOT NULL, hash TEXT NOT NULL,
        PRIMARY KEY(monitor_key,slot)
      );
      CREATE TABLE IF NOT EXISTS club_native_alerts (
        event_id TEXT PRIMARY KEY, block_number INTEGER NOT NULL, block_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('sending','sent','uncertain')),
        payload TEXT NOT NULL, orphaned INTEGER NOT NULL DEFAULT 0
      );
    `);
  }
  cursor(key){return this.db.prepare('SELECT * FROM club_native_cursor WHERE monitor_key=?').get(key);}
  history(key,n){return this.db.prepare('SELECT hash FROM club_native_history WHERE monitor_key=? AND slot=? AND number=?').get(key,n%128,n)?.hash;}
  checkpoint(key,n,hash){
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO club_native_history VALUES (?,?,?,?)').run(key,n%128,n,hash);
      this.db.prepare('INSERT INTO club_native_cursor VALUES (?,?,?) ON CONFLICT(monitor_key) DO UPDATE SET next_block=excluded.next_block,previous_hash=excluded.previous_hash').run(key,n+1,hash);
      this.db.exec('COMMIT');
    } catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  rewind(key,n,hash){
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE club_native_cursor SET next_block=?,previous_hash=? WHERE monitor_key=?').run(n+1,hash,key);
      this.db.prepare('UPDATE club_native_alerts SET orphaned=1 WHERE block_number>?').run(n);
      this.db.exec('COMMIT');
    } catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  claim(id,n,hash,event){
    return Number(this.db.prepare("INSERT OR IGNORE INTO club_native_alerts(event_id,block_number,block_hash,status,payload) VALUES (?,?,?,'sending',?)").run(id,n,hash,JSON.stringify(event)).changes)===1;
  }
  status(id,status){this.db.prepare('UPDATE club_native_alerts SET status=? WHERE event_id=?').run(status,id);}
}
module.exports={NativeStore};
