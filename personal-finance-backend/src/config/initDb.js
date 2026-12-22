const mysql = require('mysql2/promise');
const pool = require('./database');

const initDatabase = async () => {
    const dbName = process.env.DB_NAME;

    // 1. Tự động tạo database nếu chưa tồn tại (rất tiện khi tạo mới TiDB Cloud Serverless)
    if (dbName) {
        let bootstrapConn;
        try {
            bootstrapConn = await mysql.createConnection({
                host: process.env.DB_HOST,
                port: Number(process.env.DB_PORT) || 3306,
                user: process.env.DB_USER,
                password: process.env.DB_PASSWORD,
                ssl: {
                    minVersion: 'TLSv1.2',
                    rejectUnauthorized: false
                }
            });
            await bootstrapConn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName.replace(/`/g, '')}\` DEFAULT CHARACTER SET utf8mb4`);
        } catch (err) {
            console.warn('Lưu ý khi kiểm tra/tạo database:', err.message);
        } finally {
            if (bootstrapConn) await bootstrapConn.end().catch(() => {});
        }
    }

    // 2. Tự động tạo đầy đủ 7 bảng nếu chưa tồn tại
    const tables = [
        `CREATE TABLE IF NOT EXISTS users (
            id INT NOT NULL AUTO_INCREMENT,
            username VARCHAR(50) NOT NULL,
            password VARCHAR(255) NOT NULL,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY username (username)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

        `CREATE TABLE IF NOT EXISTS wallets (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            name VARCHAR(100) NOT NULL,
            balance DECIMAL(15,2) DEFAULT 0.00,
            currency VARCHAR(10) DEFAULT 'TWD',
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_wallets_user_id (user_id),
            CONSTRAINT fk_wallets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

        `CREATE TABLE IF NOT EXISTS categories (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            name VARCHAR(100) NOT NULL,
            type ENUM('INCOME','EXPENSE') NOT NULL,
            icon VARCHAR(50) DEFAULT NULL,
            color VARCHAR(20) DEFAULT NULL,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_categories_user_id (user_id),
            CONSTRAINT fk_categories_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

        `CREATE TABLE IF NOT EXISTS transactions (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            wallet_id INT NOT NULL,
            to_wallet_id INT DEFAULT NULL,
            category_id INT DEFAULT NULL,
            amount DECIMAL(15,2) NOT NULL,
            to_amount DECIMAL(15,2) DEFAULT NULL,
            type ENUM('INCOME','EXPENSE','TRANSFER') NOT NULL,
            note TEXT,
            transaction_date DATE NOT NULL,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_tx_user_id (user_id),
            KEY idx_tx_wallet_id (wallet_id),
            KEY idx_tx_to_wallet_id (to_wallet_id),
            KEY idx_tx_category_id (category_id),
            KEY idx_tx_date (transaction_date),
            CONSTRAINT fk_tx_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
            CONSTRAINT fk_tx_wallet FOREIGN KEY (wallet_id) REFERENCES wallets (id) ON DELETE RESTRICT,
            CONSTRAINT fk_tx_to_wallet FOREIGN KEY (to_wallet_id) REFERENCES wallets (id) ON DELETE RESTRICT,
            CONSTRAINT fk_tx_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

        `CREATE TABLE IF NOT EXISTS budgets (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            category_id INT NOT NULL,
            amount DECIMAL(15,2) NOT NULL,
            month INT NOT NULL,
            year INT NOT NULL,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY unique_user_budget (user_id, category_id, month, year),
            KEY idx_budgets_category_id (category_id),
            CONSTRAINT fk_budgets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
            CONSTRAINT fk_budgets_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

        `CREATE TABLE IF NOT EXISTS savings (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            name VARCHAR(255) NOT NULL,
            target_amount DECIMAL(15,2) NOT NULL,
            saved_amount DECIMAL(15,2) DEFAULT 0.00,
            target_date DATE DEFAULT NULL,
            status ENUM('ONGOING','COMPLETED') DEFAULT 'ONGOING',
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_savings_user_id (user_id),
            CONSTRAINT fk_savings_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,

        `CREATE TABLE IF NOT EXISTS debts (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            name VARCHAR(255) NOT NULL,
            type ENUM('BORROW','LEND') NOT NULL,
            total_amount DECIMAL(15,2) NOT NULL,
            paid_amount DECIMAL(15,2) DEFAULT 0.00,
            due_date DATE DEFAULT NULL,
            status ENUM('ONGOING','COMPLETED') DEFAULT 'ONGOING',
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY idx_debts_user_id (user_id),
            CONSTRAINT fk_debts_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    ];

    for (const sql of tables) {
        await pool.query(sql);
    }

    console.log('✅ Database & 7 tables are ready!');
};

module.exports = { initDatabase };
