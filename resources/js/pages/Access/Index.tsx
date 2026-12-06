import AccessFirewallPanel, { type AccessFirewallData } from '../../components/AccessFirewallPanel';
import AppLayout from '../../layouts/AppLayout';
import type { NavMenuItem } from '../../types';

interface AccessPageProps extends AccessFirewallData {
    menus: NavMenuItem[];
}

export default function AccessIndex(props: AccessPageProps) {
    return (
        <AppLayout title="My Access — Trusted IP & Unban">
            <AccessFirewallPanel {...props} />
        </AppLayout>
    );
}
