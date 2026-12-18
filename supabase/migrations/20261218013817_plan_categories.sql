-- Widen only the date-plan categories. Keep existing values and the
-- non-date default, permissions, triggers and row policies unchanged.
alter table public.plans
  drop constraint plans_category_check,
  add constraint plans_category_check check (category in (
    '데이트', '맛집', '카페', '산책', '영화', '전시·공연', '쇼핑', '체험',
    '액티비티', '운동', '드라이브', '여행', '사진 촬영', '집 데이트', '기타'
  ));
