/** Sahibin kimlik alanları: kayıtta ve eski hesapların aydınlatma onayında kullanılır. */
import { useState } from 'react';
import { isPastOrTodayDate, isValidFullName, isValidPhone, normalizeFullName, todayTr } from '@dm/shared';
import { Field } from './ui';

export function useProfile() {
  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState('');
  const errs = {
    fullName: !isValidFullName(normalizeFullName(fullName)) ? 'Ad soyadını harflerle yaz (ör. Ayşe Yılmaz).' : null,
    birthDate: !isPastOrTodayDate(birthDate, new Date()) ? 'Geçerli bir doğum tarihi gir.' : null,
    phone: phone.trim() && !isValidPhone(phone.trim()) ? 'Geçerli bir telefon numarası gir (ör. +90 555 000 00 00).' : null,
  };
  return { fullName, setFullName, birthDate, setBirthDate, phone, setPhone, errs, valid: !errs.fullName && !errs.birthDate && !errs.phone, value: { fullName: normalizeFullName(fullName), birthDate } };
}

export function ProfileFields({ p, touched, withPhone }: { p: ReturnType<typeof useProfile>; touched: boolean; withPhone?: boolean }) {
  return (
    <>
      <Field label="Ad soyad" autoComplete="name" required maxLength={100} value={p.fullName} onChange={(e) => p.setFullName(e.target.value)} error={touched ? p.errs.fullName : null} />
      <Field
        label="Doğum tarihi"
        type="date"
        autoComplete="bday"
        required
        min="1900-01-01"
        max={todayTr(new Date())}
        value={p.birthDate}
        onChange={(e) => p.setBirthDate(e.target.value)}
        hint="Ad ve doğum tarihin yalnız bir ölüm belgesi sunulursa kimliğini karşılaştırmak için kullanılır."
        error={touched ? p.errs.birthDate : null}
      />
      {withPhone && (
        <Field
          label="Telefon (isteğe bağlı)"
          type="tel"
          autoComplete="tel"
          maxLength={21}
          value={p.phone}
          onChange={(e) => p.setPhone(e.target.value)}
          hint="Hakkında ölüm belgesi sunulursa yönetici sana bu numaradan ulaşabilir."
          error={touched ? p.errs.phone : null}
        />
      )}
    </>
  );
}
