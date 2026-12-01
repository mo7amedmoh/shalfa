create index if not exists employees_import_residence_digits_idx
  on public.employees (public.employee_import_digits(residence_no));
