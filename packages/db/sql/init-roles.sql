-- Docker/CI bootstrap: same roles as the Homebrew dev setup (ADR 0002).
CREATE ROLE smartschool_owner LOGIN PASSWORD 'owner_dev_pw' CREATEDB;
CREATE ROLE smartschool_app LOGIN PASSWORD 'app_dev_pw' NOBYPASSRLS NOSUPERUSER;
CREATE DATABASE smartschool_dev OWNER smartschool_owner;
CREATE DATABASE smartschool_test OWNER smartschool_owner;
