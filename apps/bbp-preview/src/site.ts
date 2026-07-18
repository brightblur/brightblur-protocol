const redirects: Record<string, string> = {
	'#demo': '/demo/',
	'#spec': '/spec/',
	'#carriers': '/spec/#carriers',
	'#reference': '/web-component/',
	'#native': '/web-component/#native'
};

const destination = redirects[window.location.hash];
if (destination) window.location.replace(destination);
