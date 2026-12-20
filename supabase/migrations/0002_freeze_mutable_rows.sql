drop trigger if exists items_frozen on items;
create trigger items_frozen before update on items for each row execute function items_frozen_fn();
