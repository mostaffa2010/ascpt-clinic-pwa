import { Link } from 'react-router-dom';
import { PageContainer } from '@/shared/components/layout/PageContainer';
import { Card } from '@/shared/components/ui/Card';

export function AdministrationDashboardPage() {
  const adminModules = [
    {
      title: 'إدارة الموظفين والحسابات',
      description: 'إضافة الموظفين وتعيين الأدوار وتفعيل أو تعطيل الحسابات.',
      href: '/administration/users',
      iconText: '👥',
      badge: 'الموظفون',
    },
    {
      title: 'إعدادات وشفتات الأطباء',
      description: 'ضبط مستويات الأطباء (Senior/Junior) وشفتات العمل وأتعاب الكشف والجلسات.',
      href: '/administration/doctors',
      iconText: '🩺',
      badge: 'الأطباء',
    },
    {
      title: 'دليل البرامج العلاجية والتسعير',
      description: 'إدارة كتالوج البرامج العلاجية، أسعار المرضى، وأتعاب الأطباء (Senior/Junior).',
      href: '/administration/programs',
      iconText: '🏷️',
      badge: 'البرامج',
    },
    {
      title: 'إعدادات وهوية المركز',
      description: 'تعديل اسم المركز، الشعار، بيانات التواصل، ترويسة وتذييل الإيصالات.',
      href: '/administration/settings',
      iconText: '🏥',
      badge: 'المركز',
    },
    {
      title: 'سجل حركات الرقابة والنظام',
      description: 'متابعة سجل الحركات الإدارية والأمنية غير القابل للتعديل.',
      href: '/administration/audit-log',
      iconText: '📋',
      badge: 'الرقابة',
    },
  ];

  return (
    <PageContainer>
      <div className="space-y-6 text-right">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">لوحة التحكم والإدارة — ASCPT 2.0</h1>
          <p className="text-sm text-slate-600 mt-1">
            إدارة الحسابات، صلاحيات الموظفين، إعدادات الأطباء، وهوية المركز.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {adminModules.map((mod) => (
            <Link key={mod.href} to={mod.href} className="group block">
              <Card className="p-5 h-full transition-all group-hover:border-primary-300 group-hover:shadow-md">
                <div className="flex items-start justify-between gap-3">
                  <div className="text-3xl p-2 bg-slate-50 rounded-lg group-hover:bg-primary-50 transition-colors">
                    {mod.iconText}
                  </div>
                  <span className="text-xs bg-slate-100 text-slate-700 font-semibold px-2.5 py-1 rounded-full">
                    {mod.badge}
                  </span>
                </div>

                <h3 className="font-bold text-slate-900 text-lg mt-3 group-hover:text-primary-700 transition-colors">
                  {mod.title}
                </h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                  {mod.description}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      </div>
    </PageContainer>
  );
}
