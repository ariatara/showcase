-- Apply after 026 on either cart layout. No cart or order rows are changed.
DROP TRIGGER IF EXISTS check_event_cart_line;
DROP TRIGGER IF EXISTS protect_cart_member;
DROP TRIGGER IF EXISTS protect_cart_member_product;
DROP TRIGGER IF EXISTS protect_cart_public_product;
