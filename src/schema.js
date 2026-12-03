import { pool } from './db.js';
import { districts, acs } from './geo.js';

const TABLES = [
  `CREATE TABLE IF NOT EXISTS districts (
     district_no INT NOT NULL PRIMARY KEY,
     name        VARCHAR(80) NOT NULL
   ) DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS acs (
     ac_no       INT NOT NULL PRIMARY KEY,
     name        VARCHAR(120) NOT NULL,
     district_no INT NOT NULL,
     KEY idx_acs_district (district_no)
   ) DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS employees (
     id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
     level       VARCHAR(10)  NOT NULL,
     district_no INT NULL,
     ac_no       INT NULL,
     name        VARCHAR(120) NOT NULL,
     designation VARCHAR(80)  NOT NULL,
     mobile      CHAR(10)     NOT NULL,
     email       VARCHAR(160) NOT NULL,
     dob         DATE NOT NULL,
     doj         DATE NOT NULL,
     address     VARCHAR(500) NOT NULL,
     photo       MEDIUMBLOB   NOT NULL,
     photo_mime  VARCHAR(30)  NOT NULL,
     created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     UNIQUE KEY uq_emp_mobile (mobile),
     KEY idx_emp_level_district (level, district_no),
     KEY idx_emp_ac (ac_no)
   ) DEFAULT CHARSET=utf8mb4`,

  `CREATE TABLE IF NOT EXISTS admins (
     id            BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
     name          VARCHAR(120) NOT NULL,
     designation   VARCHAR(120) NOT NULL,
     email         VARCHAR(160) NOT NULL,
     mobile        CHAR(10)     NOT NULL,
     username      VARCHAR(40)  NOT NULL,
     password_hash VARCHAR(100) NOT NULL,
     created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
     UNIQUE KEY uq_admin_username (username),
     UNIQUE KEY uq_admin_email (email)
   ) DEFAULT CHARSET=utf8mb4`,
];

export async function initDb() {
  for (const sql of TABLES) await pool.query(sql);

  await pool.query(
    'INSERT INTO districts (district_no, name) VALUES ? ON DUPLICATE KEY UPDATE name = VALUES(name)',
    [districts.map((d) => [d.no, d.name])]
  );
  await pool.query(
    'INSERT INTO acs (ac_no, name, district_no) VALUES ? ON DUPLICATE KEY UPDATE name = VALUES(name), district_no = VALUES(district_no)',
    [acs.map((a) => [a.no, a.name, a.districtNo])]
  );
}
