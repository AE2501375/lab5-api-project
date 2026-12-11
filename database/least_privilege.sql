CREATE USER IF NOT EXISTS 'fixmyunit_app'@'localhost' IDENTIFIED BY 'change-me-to-a-long-random-password';

GRANT SELECT, INSERT, UPDATE ON fixmyunit.* TO 'fixmyunit_app'@'localhost';

GRANT DELETE ON fixmyunit.sessions TO 'fixmyunit_app'@'localhost';

FLUSH PRIVILEGES;
